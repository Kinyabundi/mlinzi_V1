import { Inject, Injectable, Logger } from "@nestjs/common";
import { Prisma, type PrismaClient } from "@mlinzi/db";
import { buildLogEntry, logDecision, type HederaClient } from "@mlinzi/hedera";
import { evaluatePolicy, type PastMove, type PolicyConfig, type PolicyContext, type RuleResult } from "@mlinzi/policy";
import type { GuardianConfig, Proposal, VerdictOutcome } from "@mlinzi/shared";
import { GUARDIAN_CONFIG } from "../config/config.module";
import { DB, HEDERA_CLIENT } from "../infra/infra.module";

export const POLICY_CONFIG = Symbol("POLICY_CONFIG");

const SERVICE = "guardian";
const HISTORY_DAYS = 30;
const HISTORY_LIMIT = 500;

export interface ReviewResult {
  proposalId: string;
  outcome: VerdictOutcome;
  rulesFired: RuleResult[];
  hcs: {
    topicId: string;
    proposalSequenceNumber: number;
    verdictSequenceNumber: number;
    verdictTransactionId: string;
  };
}

export const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * Runs a proposal through policy, persists it, and logs proposal + verdict to HCS.
 * The verdict comes only from @mlinzi/policy; this service only gathers facts and records.
 */
@Injectable()
export class ReviewService {
  private readonly logger = new Logger(ReviewService.name);

  constructor(
    @Inject(DB) private readonly db: PrismaClient,
    @Inject(HEDERA_CLIENT) private readonly hedera: HederaClient,
    @Inject(GUARDIAN_CONFIG) private readonly config: GuardianConfig,
    @Inject(POLICY_CONFIG) private readonly policy: PolicyConfig,
  ) {}

  async review(proposal: Proposal, a2aTaskId: string, now: Date = new Date()): Promise<ReviewResult> {
    // TODO(day 3): ENS check — REJECT if targetEns doesn't resolve to proposal.target.
    const context = await this.buildContext(proposal, now);
    const decision = evaluatePolicy(proposal, this.policy, context);

    const record = await this.db.proposal.create({
      data: {
        a2aTaskId,
        action: proposal.action,
        amount: new Prisma.Decimal(proposal.amount),
        asset: proposal.asset,
        target: proposal.target,
        targetEns: proposal.targetEns ?? null,
        reasoning: proposal.reasoning,
      },
    });

    const topicId = this.config.HCS_TOPIC_ID;
    const proposalLog = await logDecision(
      this.hedera,
      topicId,
      buildLogEntry("PROPOSAL", SERVICE, { proposalId: record.id, a2aTaskId, ...proposal }),
    );
    const verdictLog = await logDecision(
      this.hedera,
      topicId,
      buildLogEntry("VERDICT", SERVICE, {
        proposalId: record.id,
        a2aTaskId,
        outcome: decision.outcome,
        rulesFired: decision.rulesFired,
        proposalSequenceNumber: proposalLog.sequenceNumber,
      }),
    );

    await this.db.$transaction([
      this.db.verdict.create({
        data: {
          proposalId: record.id,
          outcome: decision.outcome,
          rulesFired: decision.rulesFired,
          hcsSequenceNumber: BigInt(verdictLog.sequenceNumber),
        },
      }),
      // ALLOW reserves budget immediately, so a burst of proposals can't slip past the daily cap.
      // Deposits into the vault aren't spending and don't count.
      ...(decision.outcome === "ALLOW" && proposal.action === "TRANSFER" ? [this.reserveSpend(proposal, now)] : []),
    ]);

    this.logger.log(
      `proposal ${record.id} → ${decision.outcome} (HCS #${verdictLog.sequenceNumber}) ` +
        `${decision.rulesFired.map((r) => r.rule).join(", ") || "no rules fired"}`,
    );

    return {
      proposalId: record.id,
      outcome: decision.outcome,
      rulesFired: decision.rulesFired,
      hcs: {
        topicId,
        proposalSequenceNumber: proposalLog.sequenceNumber,
        verdictSequenceNumber: verdictLog.sequenceNumber,
        verdictTransactionId: verdictLog.transactionId,
      },
    };
  }

  /** Malformed input is still recorded on HCS — no silent paths. */
  async logInvalidProposal(a2aTaskId: string, issues: string[]): Promise<number> {
    const logged = await logDecision(
      this.hedera,
      this.config.HCS_TOPIC_ID,
      buildLogEntry("STATE_CHANGE", SERVICE, { event: "invalid_proposal", a2aTaskId, issues }),
    );
    return logged.sequenceNumber;
  }

  private async buildContext(proposal: Proposal, now: Date): Promise<PolicyContext> {
    const counter = await this.db.spendCounter.findUnique({
      where: {
        accountId_day_asset: {
          accountId: this.config.TREASURY_HOT_ACCOUNT_ID,
          day: startOfUtcDay(now),
          asset: proposal.asset,
        },
      },
    });

    // Moves that count as "done": allowed, or escalated and co-signed.
    const past = await this.db.proposal.findMany({
      where: {
        createdAt: { gte: new Date(now.getTime() - HISTORY_DAYS * 86_400_000) },
        OR: [{ verdict: { outcome: "ALLOW" } }, { approval: { status: "SIGNED" } }],
      },
      select: { action: true, amount: true, asset: true, target: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: HISTORY_LIMIT,
    });
    const history: PastMove[] = past.map((p) => ({
      action: p.action,
      amount: p.amount.toNumber(),
      asset: p.asset,
      target: p.target,
      at: p.createdAt,
    }));

    return { now, spentToday: counter?.totalSpent.toNumber() ?? 0, history };
  }

  private reserveSpend(proposal: Proposal, now: Date) {
    const key = {
      accountId: this.config.TREASURY_HOT_ACCOUNT_ID,
      day: startOfUtcDay(now),
      asset: proposal.asset,
    };
    const amount = new Prisma.Decimal(proposal.amount);
    return this.db.spendCounter.upsert({
      where: { accountId_day_asset: key },
      create: { ...key, totalSpent: amount },
      update: { totalSpent: { increment: amount } },
    });
  }
}
