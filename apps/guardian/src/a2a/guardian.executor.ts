import { Injectable, Logger } from "@nestjs/common";
import { TaskState } from "@a2a-js/sdk";
import { AgentEvent, type AgentExecutor, type ExecutionEventBus, type RequestContext } from "@a2a-js/sdk/server";
import { hashscanTopicUrl, hashscanTransactionUrl } from "@mlinzi/hedera";
import type { GuardianVerdict } from "@mlinzi/shared";
import { ApprovalsService, type CoSignRequest } from "../approvals/approvals.service";
import { ReviewService } from "../review/review.service";
import { TaskRegistry } from "../tasks/task-registry.service";
import { agentMessage, dataPart, parseProposalFromMessage, STATE_FOR_OUTCOME, taskStatus, textPart } from "./parts";

/**
 * A2A executor for review_proposal. Validates the proposal, asks ReviewService
 * (policy + db + HCS) for a verdict, and maps it onto the task state.
 */
@Injectable()
export class GuardianExecutor implements AgentExecutor {
  private readonly logger = new Logger(GuardianExecutor.name);

  constructor(
    private readonly reviews: ReviewService,
    private readonly approvals: ApprovalsService,
    private readonly tasks: TaskRegistry,
  ) {}

  async execute(ctx: RequestContext, bus: ExecutionEventBus): Promise<void> {
    const { taskId, contextId } = ctx;
    const update = (state: TaskState, text: string, data?: Record<string, unknown>) =>
      bus.publish(
        AgentEvent.statusUpdate({
          taskId,
          contextId,
          status: taskStatus(state, agentMessage(taskId, contextId, data ? [textPart(text), dataPart(data)] : [textPart(text)])),
          metadata: undefined,
        }),
      );

    // A follow-up message on an existing task: report its current state.
    // (Day 2: co-sign completion arrives via mirror-node polling, not chat.)
    if (ctx.task) {
      bus.publish(AgentEvent.task(ctx.task));
      bus.finished();
      return;
    }

    bus.publish(
      AgentEvent.task({
        id: taskId,
        contextId,
        status: taskStatus(TaskState.TASK_STATE_SUBMITTED),
        artifacts: [],
        history: [ctx.userMessage],
        metadata: undefined,
      }),
    );
    update(TaskState.TASK_STATE_WORKING, "Reviewing proposal");

    try {
      const parsed = parseProposalFromMessage(ctx.userMessage);
      if (!parsed.ok) {
        const seq = await this.reviews.logInvalidProposal(taskId, parsed.issues);
        update(TaskState.TASK_STATE_FAILED, `Invalid proposal: ${parsed.issues.join("; ")}`, {
          outcome: "INVALID",
          issues: parsed.issues,
          hcsSequenceNumber: seq,
        });
        return;
      }

      const result = await this.reviews.review(parsed.proposal, taskId);

      // ESCALATE: schedule the move out of the 2-of-2 vault; the task waits for both signatures.
      let approval: CoSignRequest | undefined;
      if (result.outcome === "ESCALATE") {
        try {
          approval = await this.approvals.requestCoSign(parsed.proposal, result.proposalId, taskId);
          this.tasks.remember(taskId, ctx.context);
        } catch (e) {
          this.logger.error(`co-sign request failed for ${taskId}: ${e instanceof Error ? e.message : "unknown error"}`);
          update(TaskState.TASK_STATE_FAILED, "Escalated, but the guardian could not create the co-sign request");
          return;
        }
      }

      const verdict: GuardianVerdict = {
        outcome: result.outcome,
        proposalId: result.proposalId,
        rulesFired: result.rulesFired,
        hcs: {
          ...result.hcs,
          topicUrl: hashscanTopicUrl(result.hcs.topicId),
          verdictTransactionUrl: hashscanTransactionUrl(result.hcs.verdictTransactionId),
        },
        ...(approval ? { approval } : {}),
      };

      bus.publish(
        AgentEvent.artifactUpdate({
          taskId,
          contextId,
          artifact: {
            artifactId: "verdict",
            name: "verdict",
            description: "Guardian verdict with the rules that fired and its HCS proof",
            parts: [dataPart(verdict)],
            metadata: undefined,
            extensions: [],
          },
          append: false,
          lastChunk: true,
          metadata: undefined,
        }),
      );

      const reasons = result.rulesFired.map((r) => r.reason).join("; ");
      const summary = {
        ALLOW: "ALLOW: proposal is within policy",
        ESCALATE: `ESCALATE: ${reasons}. Awaiting co-sign of schedule ${approval?.scheduleId ?? "?"} by agent and approver`,
        REJECT: `REJECT: ${reasons}`,
      }[result.outcome];
      update(STATE_FOR_OUTCOME[result.outcome], `${summary}. HCS #${result.hcs.verdictSequenceNumber}`, verdict);
    } catch (e) {
      // Don't leak internals to the caller; details stay in the server log.
      this.logger.error(`review failed for task ${taskId}: ${e instanceof Error ? e.message : "unknown error"}`);
      update(TaskState.TASK_STATE_FAILED, "Guardian could not complete the review");
    } finally {
      bus.finished();
    }
  }

  async cancelTask(taskId: string, bus: ExecutionEventBus): Promise<void> {
    // Reviews finish in seconds and verdicts are final once on HCS; nothing to cancel.
    this.logger.warn(`cancel requested for ${taskId}; reviews are not cancellable`);
    bus.finished();
  }
}
