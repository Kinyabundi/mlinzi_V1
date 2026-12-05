import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { TaskState } from "@a2a-js/sdk";
import type { PrismaClient } from "@mlinzi/db";
import {
  buildLogEntry,
  createScheduledMove,
  DEFAULT_SCHEDULE_LIFETIME_SECONDS,
  getSchedule,
  getScheduledTransactionResult,
  getTokenDecimals,
  hashscanScheduleUrl,
  hashscanTransactionUrl,
  logDecision,
  scheduleStatus,
  timestampToMs,
  type HederaClient,
} from "@mlinzi/hedera";
import type { GuardianConfig, Proposal } from "@mlinzi/shared";
import { GUARDIAN_CONFIG } from "../config/config.module";
import { DB, HEDERA_CLIENT } from "../infra/infra.module";
import { TaskRegistry } from "../tasks/task-registry.service";

const SERVICE = "guardian";
export const POLL_INTERVAL_MS = 5_000;

export interface CoSignRequest {
  scheduleId: string;
  scheduleUrl: string;
  scheduleTxId: string;
  from: string;
  signersNeeded: string[];
  expiresInMinutes: number;
  hcsSequenceNumber: number;
}

/**
 * Escalated moves: the guardian schedules the transfer out of the 2-of-2 vault
 * and waits. Only when the agent AND the human approver sign does Hedera
 * execute it. A poller watches the mirror node and closes the loop.
 */
@Injectable()
export class ApprovalsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ApprovalsService.name);
  private timer?: NodeJS.Timeout;
  private polling = false;

  constructor(
    @Inject(DB) private readonly db: PrismaClient,
    @Inject(HEDERA_CLIENT) private readonly hedera: HederaClient,
    @Inject(GUARDIAN_CONFIG) private readonly config: GuardianConfig,
    private readonly tasks: TaskRegistry,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.pollOnce(), POLL_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async requestCoSign(proposal: Proposal, proposalId: string, a2aTaskId: string): Promise<CoSignRequest> {
    // Escalations pay OUT of the vault. Anything else (e.g. a deposit into it) has no
    // business in a vault schedule: it would need no vault signature at all.
    if (proposal.action !== "TRANSFER" || proposal.target === this.config.VAULT_ACCOUNT_ID) {
      throw new Error(`refusing to schedule ${proposal.action} to ${proposal.target} from the vault`);
    }
    const decimals = await getTokenDecimals(this.config.HEDERA_MIRROR_NODE_URL, this.config.USDC_TOKEN_ID);
    const scheduled = await createScheduledMove(
      this.hedera,
      { proposal, from: this.config.VAULT_ACCOUNT_ID, usdcTokenId: this.config.USDC_TOKEN_ID, usdcDecimals: decimals },
      `mlinzi escalation ${proposalId}`,
    );
    await this.db.approval.create({
      data: { proposalId, scheduleId: scheduled.scheduleId, scheduleTxId: scheduled.transactionId },
    });
    const logged = await logDecision(
      this.hedera,
      this.config.HCS_TOPIC_ID,
      buildLogEntry("STATE_CHANGE", SERVICE, {
        event: "approval_requested",
        proposalId,
        a2aTaskId,
        scheduleId: scheduled.scheduleId,
        from: this.config.VAULT_ACCOUNT_ID,
      }),
    );
    this.logger.log(`proposal ${proposalId}: co-sign requested, schedule ${scheduled.scheduleId}`);
    return {
      scheduleId: scheduled.scheduleId,
      scheduleUrl: hashscanScheduleUrl(scheduled.scheduleId),
      scheduleTxId: scheduled.transactionId,
      from: this.config.VAULT_ACCOUNT_ID,
      signersNeeded: ["treasury agent", "human approver"],
      expiresInMinutes: DEFAULT_SCHEDULE_LIFETIME_SECONDS / 60,
      hcsSequenceNumber: logged.sequenceNumber,
    };
  }

  /** One pass over pending approvals. Public for tests and manual triggering. */
  async pollOnce(now: Date = new Date()): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const pending = await this.db.approval.findMany({
        where: { status: "PENDING", scheduleId: { not: null } },
        include: { proposal: { select: { a2aTaskId: true } } },
      });
      for (const approval of pending) {
        try {
          await this.check(approval.id, approval.scheduleId ?? "", approval.scheduleTxId, approval.proposalId, approval.proposal.a2aTaskId, now);
        } catch (e) {
          this.logger.warn(`poll ${approval.scheduleId}: ${e instanceof Error ? e.message : "unknown error"}`);
        }
      }
    } finally {
      this.polling = false;
    }
  }

  private async check(
    approvalId: string,
    scheduleId: string,
    scheduleTxId: string | null,
    proposalId: string,
    a2aTaskId: string | null,
    now: Date,
  ): Promise<void> {
    const info = await getSchedule(this.config.HEDERA_MIRROR_NODE_URL, scheduleId);
    if (!info) return; // mirror node hasn't ingested it yet
    const status = scheduleStatus(info, now);
    if (status === "PENDING") return;

    if (status === "EXECUTED") {
      const executed = scheduleTxId
        ? await getScheduledTransactionResult(this.config.HEDERA_MIRROR_NODE_URL, scheduleTxId)
        : null;
      if (!executed) return; // executed but the transfer record isn't on the mirror node yet
      const ok = executed.result === "SUCCESS";
      const txUrl = hashscanTransactionUrl(executed.transactionId.replace(/-(\d+)-(\d+)$/, "@$1.$2"));

      await this.db.$transaction([
        this.db.approval.update({
          where: { id: approvalId },
          data: {
            status: ok ? "SIGNED" : "FAILED",
            signedAt: new Date(timestampToMs(info.executed_timestamp ?? "0")),
            signedBy: `${info.signatures.length} signatures (agent + approver)`,
            executedTxId: executed.transactionId,
            result: executed.result,
          },
        }),
        this.db.verdict.update({ where: { proposalId }, data: { txId: executed.transactionId } }),
      ]);
      const logged = await logDecision(
        this.hedera,
        this.config.HCS_TOPIC_ID,
        buildLogEntry("STATE_CHANGE", SERVICE, {
          event: ok ? "approval_executed" : "approval_execution_failed",
          proposalId,
          a2aTaskId,
          scheduleId,
          transactionId: executed.transactionId,
          result: executed.result,
        }),
      );
      if (a2aTaskId) {
        await this.tasks.finish(
          a2aTaskId,
          ok ? TaskState.TASK_STATE_COMPLETED : TaskState.TASK_STATE_FAILED,
          ok
            ? `Co-signed by agent and approver; transfer executed. HCS #${logged.sequenceNumber}`
            : `Co-signed, but the transfer failed: ${executed.result}. HCS #${logged.sequenceNumber}`,
          { scheduleId, transactionId: executed.transactionId, transactionUrl: txUrl, result: executed.result },
        );
      }
      this.logger.log(`schedule ${scheduleId} executed: ${executed.result}`);
      return;
    }

    // EXPIRED or DELETED: nobody co-signed in time.
    await this.db.approval.update({ where: { id: approvalId }, data: { status: "EXPIRED" } });
    const logged = await logDecision(
      this.hedera,
      this.config.HCS_TOPIC_ID,
      buildLogEntry("STATE_CHANGE", SERVICE, { event: "approval_expired", proposalId, a2aTaskId, scheduleId, status }),
    );
    if (a2aTaskId) {
      await this.tasks.finish(
        a2aTaskId,
        TaskState.TASK_STATE_FAILED,
        `Co-sign window ${status.toLowerCase()}; nothing moved. HCS #${logged.sequenceNumber}`,
      );
    }
    this.logger.log(`schedule ${scheduleId} ${status.toLowerCase()}`);
  }
}
