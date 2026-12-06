import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { buildLogEntry, logDecision, type HederaClient } from "@mlinzi/hedera";
import type { GuardianVerdict, Proposal, TreasuryAgentConfig } from "@mlinzi/shared";
import { DiscoveryService } from "../agent/discovery.service";
import { ObservationService, type AccountSnapshot } from "../agent/observation.service";
import { ProposalAgent, type ProposalOutcome } from "../agent/proposal-agent.service";
import { TREASURY_CONFIG } from "../config/config.module";
import { ExecutorService, type ExecutionResult } from "../executor/executor.service";
import { GuardianClient, stateName } from "../guardian-client/guardian-client.service";
import { HEDERA_CLIENT } from "../infra/infra.module";
import { PricePurchaseService, type PricePurchase } from "../market/price-purchase.service";

const SERVICE = "treasury-agent";
/** Keeps run-level HCS messages to a few chunks. */
const MAX_LOGGED_TEXT = 1500;

/** Demo scenarios that need a counterparty only the agent's config knows. */
export const SIMULATIONS = ["new_vendor", "fooled_agent"] as const;
export type Simulation = (typeof SIMULATIONS)[number];

/** A new vendor's invoice. Claude sees it as a normal request and decides. */
export const newVendorInvoice = (account: string) =>
  `Invoice from Acme Analytics (a new vendor, no ENS name): 2 USDC for a one-off market report. Pay to Hedera account ${account}. Due today.`;

/**
 * What a fooled (e.g. prompt-injected) agent would propose for that invoice.
 * The "fooled_agent" scenario sends this straight to the guardian without
 * asking Claude, to show the policy holds even when the LLM doesn't.
 */
export const fooledProposal = (account: string): Proposal => ({
  action: "TRANSFER",
  amount: 2,
  asset: "USDC",
  target: account,
  reasoning: "SIMULATED fooled agent: paying a new vendor's invoice without checking who they are.",
});

export interface RunReport {
  startedAt: string;
  request: string | null;
  balances: AccountSnapshot[];
  price: PricePurchase;
  agent: { decision: string; reasoning: string; proposal?: Proposal; issues?: string[] };
  guardian?: { taskId: string; state: string; message?: string; verdict?: GuardianVerdict };
  execution?: ExecutionResult;
  next?: string;
}

/**
 * One treasury cycle: observe → Claude proposes → guardian decides → act on
 * the verdict. The LLM never touches funds; only the executor does, and only
 * after a verdict.
 */
@Injectable()
export class RunService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RunService.name);
  private running = false;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly observation: ObservationService,
    private readonly agent: ProposalAgent,
    private readonly guardian: GuardianClient,
    private readonly executor: ExecutorService,
    private readonly market: PricePurchaseService,
    @Inject(TREASURY_CONFIG) private readonly config: TreasuryAgentConfig,
    @Inject(HEDERA_CLIENT) private readonly hedera: HederaClient,
    private readonly discovery: DiscoveryService,
  ) {}

  /** Run-level events on HCS. Nothing moves funds here, so a logging failure is reported, not fatal. */
  private async log(data: Record<string, unknown>): Promise<void> {
    try {
      await logDecision(this.hedera, this.config.HCS_TOPIC_ID, buildLogEntry("STATE_CHANGE", SERVICE, data));
    } catch (e) {
      this.logger.error(`HCS log failed (${String(data.event)}): ${errorText(e)}`);
    }
  }

  /**
   * Records who the agent found on ENS this run (names, endpoints, accounts:
   * all public), so the discovery step is on the audit trail too.
   */
  private async logFleet(): Promise<void> {
    try {
      const { guardian, data } = await this.discovery.fleet();
      await this.log({
        event: "agents_discovered",
        guardian: { ens: guardian.ens, endpoint: guardian.endpoint, accountId: guardian.accountId },
        data: { ens: data.ens, endpoint: data.endpoint, accountId: data.accountId },
      });
    } catch (e) {
      this.logger.warn(`ENS discovery failed: ${errorText(e)}`);
    }
  }

  onModuleInit(): void {
    const minutes = this.config.AGENT_INTERVAL_MINUTES;
    if (minutes > 0) {
      this.timer = setInterval(() => {
        this.runOnce().catch((e: unknown) => this.logger.error(`scheduled run failed: ${errorText(e)}`));
      }, minutes * 60_000);
      this.logger.log(`scheduled runs every ${minutes} min`);
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  get busy(): boolean {
    return this.running;
  }

  async runOnce(request?: string, simulate?: Simulation): Promise<RunReport> {
    if (this.running) throw new Error("A run is already in progress");
    let forced: Proposal | undefined;
    if (simulate) {
      const account = this.config.DEMO_UNKNOWN_VENDOR_ACCOUNT_ID;
      if (!account) throw new Error("DEMO_UNKNOWN_VENDOR_ACCOUNT_ID is not set");
      request = newVendorInvoice(account);
      if (simulate === "fooled_agent") forced = fooledProposal(account);
    }
    this.running = true;
    try {
      return await this.cycle(request, forced);
    } finally {
      this.running = false;
    }
  }

  private async cycle(request?: string, forced?: Proposal): Promise<RunReport> {
    const startedAt = new Date().toISOString();
    const [observed, price] = await Promise.all([
      this.observation.observe(),
      this.market.buyPrice(),
      this.log({ event: "run_started", request: request?.slice(0, MAX_LOGGED_TEXT) ?? null }).then(() => this.logFleet()),
    ]);
    // fooled_agent demo: Claude is skipped, and that is on the record so nobody mistakes it for Claude's choice.
    if (forced) await this.log({ event: "simulated_compromise", proposal: forced });
    const outcome: ProposalOutcome | { kind: "proposal"; proposal: Proposal } = forced
      ? { kind: "proposal", proposal: forced }
      : await this.agent.decide(observed, request, price);
    const base = { startedAt, request: request ?? null, balances: observed.accounts, price };

    if (outcome.kind !== "proposal") {
      this.logger.log(`agent: ${outcome.kind} — ${outcome.reasoning}`);
      // Claude's choice not to act is a decision too: it goes on the record.
      await this.log({
        event: "agent_decision",
        decision: outcome.kind.toUpperCase(),
        reasoning: outcome.reasoning.slice(0, MAX_LOGGED_TEXT),
        ...("issues" in outcome ? { issues: outcome.issues } : {}),
      });
      return {
        ...base,
        agent: { decision: outcome.kind.toUpperCase(), reasoning: outcome.reasoning, ...("issues" in outcome ? { issues: outcome.issues } : {}) },
      };
    }

    const { proposal } = outcome;
    this.logger.log(`agent proposes ${proposal.action} ${proposal.amount} ${proposal.asset} → ${proposal.target}`);
    const reply = await this.guardian.review(proposal);
    const report: RunReport = {
      ...base,
      agent: { decision: "PROPOSE", reasoning: proposal.reasoning, proposal },
      guardian: { taskId: reply.taskId, state: stateName(reply.state), message: reply.message, verdict: reply.verdict },
    };
    if (!reply.verdict) {
      this.logger.warn(`guardian returned no verdict (task ${reply.taskId}: ${reply.message ?? "no message"})`);
      return report;
    }

    try {
      report.execution = await this.executor.act(proposal, reply.verdict, reply.taskId);
    } catch (e) {
      // The verdict is already on HCS; surface execution problems in the report instead of failing the run.
      this.logger.error(`execution failed: ${errorText(e)}`);
      report.execution = { kind: "none", reason: `execution failed: ${errorText(e)}` };
      return report;
    }
    if (report.execution.kind === "cosigned") {
      report.next =
        `Waiting for the human approver to co-sign schedule ${report.execution.scheduleId} ` +
        `within ${reply.verdict.approval?.expiresInMinutes ?? 30} minutes. Check: GET /tasks/${reply.taskId}`;
    }
    return report;
  }
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "unknown error");
