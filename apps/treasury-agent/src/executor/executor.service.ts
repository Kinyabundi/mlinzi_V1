import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  buildLogEntry,
  buildMoveTransaction,
  getTokenDecimals,
  hashscanTransactionUrl,
  logDecision,
  signSchedule,
  type HederaClient,
} from "@mlinzi/hedera";
import type { GuardianVerdict, Proposal, TreasuryAgentConfig } from "@mlinzi/shared";
import { TREASURY_CONFIG } from "../config/config.module";
import { HEDERA_CLIENT } from "../infra/infra.module";

const SERVICE = "treasury-agent";

export type ExecutionResult =
  | { kind: "executed"; transactionId: string; transactionUrl: string; status: string; hcsSequenceNumber: number }
  | { kind: "cosigned"; scheduleId: string; status: string; hcsSequenceNumber: number }
  | { kind: "none"; reason: string };

/**
 * Acts on a guardian verdict — and only on a verdict. ALLOW: move funds from
 * the hot account. ESCALATE: add the agent's half of the vault's 2-of-2
 * signature; the human's half decides. REJECT: nothing.
 */
@Injectable()
export class ExecutorService {
  private readonly logger = new Logger(ExecutorService.name);

  constructor(
    @Inject(HEDERA_CLIENT) private readonly hedera: HederaClient,
    @Inject(TREASURY_CONFIG) private readonly config: TreasuryAgentConfig,
  ) {}

  async act(proposal: Proposal, verdict: GuardianVerdict, a2aTaskId: string): Promise<ExecutionResult> {
    switch (verdict.outcome) {
      case "ALLOW":
        return this.executeAllowed(proposal, verdict, a2aTaskId);
      case "ESCALATE":
        return this.cosign(verdict, a2aTaskId);
      case "REJECT":
        return { kind: "none", reason: "rejected by guardian; nothing moves" };
    }
  }

  private async executeAllowed(proposal: Proposal, verdict: GuardianVerdict, a2aTaskId: string): Promise<ExecutionResult> {
    const decimals = await getTokenDecimals(this.config.HEDERA_MIRROR_NODE_URL, this.config.USDC_TOKEN_ID);
    const tx = buildMoveTransaction({
      proposal,
      from: this.config.TREASURY_HOT_ACCOUNT_ID,
      usdcTokenId: this.config.USDC_TOKEN_ID,
      usdcDecimals: decimals,
    });
    const response = await tx.execute(this.hedera);
    const receipt = await response.getReceipt(this.hedera);
    const transactionId = response.transactionId.toString();
    const status = receipt.status.toString();

    const logged = await logDecision(
      this.hedera,
      this.config.HCS_TOPIC_ID,
      buildLogEntry("EXECUTION", SERVICE, {
        event: "allowed_move_executed",
        proposalId: verdict.proposalId,
        a2aTaskId,
        verdictSequenceNumber: verdict.hcs.verdictSequenceNumber,
        action: proposal.action,
        amount: proposal.amount,
        asset: proposal.asset,
        from: this.config.TREASURY_HOT_ACCOUNT_ID,
        target: proposal.target,
        transactionId,
        status,
      }),
    );
    this.logger.log(`executed ${proposal.amount} ${proposal.asset} → ${proposal.target}: ${status} (${transactionId})`);
    return {
      kind: "executed",
      transactionId,
      transactionUrl: hashscanTransactionUrl(transactionId),
      status,
      hcsSequenceNumber: logged.sequenceNumber,
    };
  }

  private async cosign(verdict: GuardianVerdict, a2aTaskId: string): Promise<ExecutionResult> {
    if (!verdict.approval) return { kind: "none", reason: "escalated, but the guardian created no schedule" };
    const { scheduleId } = verdict.approval;
    let signed: { status: string; transactionId: string };
    try {
      signed = await signSchedule(this.hedera, scheduleId);
    } catch (e) {
      // Not fatal: the schedule may already be executed, deleted or expired. Report, don't crash.
      const reason = e instanceof Error ? e.message : "unknown error";
      this.logger.warn(`could not co-sign ${scheduleId}: ${reason}`);
      return { kind: "none", reason: `agent co-sign not added: ${reason}` };
    }
    const logged = await logDecision(
      this.hedera,
      this.config.HCS_TOPIC_ID,
      buildLogEntry("STATE_CHANGE", SERVICE, {
        event: "agent_cosigned",
        proposalId: verdict.proposalId,
        a2aTaskId,
        scheduleId,
        status: signed.status,
        transactionId: signed.transactionId,
      }),
    );
    this.logger.log(`co-signed schedule ${scheduleId} as agent: ${signed.status}; awaiting human approver`);
    return { kind: "cosigned", scheduleId, status: signed.status, hcsSequenceNumber: logged.sequenceNumber };
  }
}
