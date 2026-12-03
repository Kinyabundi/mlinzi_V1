import { Role, TaskState, type Message } from "@a2a-js/sdk";
import type { AgentExecutionEvent, ExecutionEventBus, RequestContext } from "@a2a-js/sdk/server";
import type { VerdictOutcome } from "@mlinzi/shared";
import type { ApprovalsService } from "../approvals/approvals.service";
import type { ReviewResult, ReviewService } from "../review/review.service";
import type { TaskRegistry } from "../tasks/task-registry.service";
import { buildAgentCard, REVIEW_SKILL_ID } from "./agent-card";
import { GuardianExecutor } from "./guardian.executor";
import { dataPart, parseProposalFromMessage, textPart } from "./parts";

// Fake IDs for tests only.
const PROPOSAL = { action: "TRANSFER", amount: 2, asset: "USDC", target: "0.0.5001", reasoning: "test" };

const userMessage = (parts = [dataPart(PROPOSAL)]): Message => ({
  messageId: "m1",
  contextId: "c1",
  taskId: "",
  role: Role.ROLE_USER,
  parts,
  metadata: undefined,
  extensions: [],
  referenceTaskIds: [],
});

class RecordingBus {
  events: AgentExecutionEvent[] = [];
  done = false;
  publish(e: AgentExecutionEvent) {
    this.events.push(e);
  }
  finished() {
    this.done = true;
  }
  get finalState(): TaskState | undefined {
    const updates = this.events.filter((e) => e.kind === "statusUpdate");
    const last = updates[updates.length - 1];
    return last?.kind === "statusUpdate" ? last.data.status?.state : undefined;
  }
}

const fakeResult = (outcome: VerdictOutcome): ReviewResult => ({
  proposalId: "p1",
  outcome,
  rulesFired: outcome === "ALLOW" ? [] : [{ rule: "per_tx_limit", outcome, reason: "test reason" }],
  hcs: { topicId: "0.0.7", proposalSequenceNumber: 1, verdictSequenceNumber: 2, verdictTransactionId: "0.0.9@1.2" },
});

function setup(outcome: VerdictOutcome) {
  const reviews = {
    review: jest.fn().mockResolvedValue(fakeResult(outcome)),
    logInvalidProposal: jest.fn().mockResolvedValue(3),
  };
  const approvals = {
    requestCoSign: jest.fn().mockResolvedValue({ scheduleId: "0.0.42", signersNeeded: ["treasury agent", "human approver"] }),
  };
  const tasks = { remember: jest.fn() };
  const executor = new GuardianExecutor(
    reviews as unknown as ReviewService,
    approvals as unknown as ApprovalsService,
    tasks as unknown as TaskRegistry,
  );
  return { reviews, approvals, tasks, executor };
}

const CALL_CONTEXT = { user: undefined };
const ctx = (message: Message) =>
  ({ taskId: "t1", contextId: "c1", userMessage: message, task: undefined, context: CALL_CONTEXT }) as unknown as RequestContext;

describe("GuardianExecutor", () => {
  it.each([
    ["ALLOW", TaskState.TASK_STATE_COMPLETED],
    ["ESCALATE", TaskState.TASK_STATE_INPUT_REQUIRED],
    ["REJECT", TaskState.TASK_STATE_FAILED],
  ] as const)("maps %s to task state %s", async (outcome, state) => {
    const { executor, reviews } = setup(outcome);
    const bus = new RecordingBus();
    await executor.execute(ctx(userMessage()), bus as unknown as ExecutionEventBus);

    expect(bus.events[0]?.kind).toBe("task"); // SDK requires the task event first
    expect(bus.finalState).toBe(state);
    expect(bus.events.some((e) => e.kind === "artifactUpdate")).toBe(true);
    expect(reviews.review).toHaveBeenCalledWith(PROPOSAL, "t1");
    expect(bus.done).toBe(true);
  });

  it("on ESCALATE, schedules a co-sign and remembers the task for the poller", async () => {
    const { executor, approvals, tasks } = setup("ESCALATE");
    const bus = new RecordingBus();
    await executor.execute(ctx(userMessage()), bus as unknown as ExecutionEventBus);

    expect(approvals.requestCoSign).toHaveBeenCalledWith(PROPOSAL, "p1", "t1");
    expect(tasks.remember).toHaveBeenCalledWith("t1", CALL_CONTEXT);
    expect(JSON.stringify(bus.events)).toContain("0.0.42");
    expect(bus.finalState).toBe(TaskState.TASK_STATE_INPUT_REQUIRED);
  });

  it("does not schedule anything for ALLOW or REJECT", async () => {
    for (const outcome of ["ALLOW", "REJECT"] as const) {
      const { executor, approvals } = setup(outcome);
      await executor.execute(ctx(userMessage()), new RecordingBus() as unknown as ExecutionEventBus);
      expect(approvals.requestCoSign).not.toHaveBeenCalled();
    }
  });

  it("fails the task if the co-sign request can't be created", async () => {
    const { executor, approvals } = setup("ESCALATE");
    approvals.requestCoSign.mockRejectedValue(new Error("INSUFFICIENT_PAYER_BALANCE"));
    const bus = new RecordingBus();
    await executor.execute(ctx(userMessage()), bus as unknown as ExecutionEventBus);
    expect(bus.finalState).toBe(TaskState.TASK_STATE_FAILED);
    expect(bus.done).toBe(true);
  });

  it("fails invalid proposals without reviewing them, and logs them to HCS", async () => {
    const { executor, reviews } = setup("ALLOW");
    const bus = new RecordingBus();
    await executor.execute(ctx(userMessage([dataPart({ ...PROPOSAL, amount: -1 })])), bus as unknown as ExecutionEventBus);

    expect(bus.finalState).toBe(TaskState.TASK_STATE_FAILED);
    expect(reviews.review).not.toHaveBeenCalled();
    expect(reviews.logInvalidProposal).toHaveBeenCalledWith("t1", [expect.stringContaining("amount")]);
  });

  it("fails without leaking internals when the review throws", async () => {
    const { executor, reviews } = setup("ALLOW");
    reviews.review.mockRejectedValue(new Error("db password=hunter2"));
    const bus = new RecordingBus();
    await executor.execute(ctx(userMessage()), bus as unknown as ExecutionEventBus);

    expect(bus.finalState).toBe(TaskState.TASK_STATE_FAILED);
    expect(JSON.stringify(bus.events)).not.toContain("hunter2");
    expect(bus.done).toBe(true);
  });
});

describe("parseProposalFromMessage", () => {
  it("reads a data part", () => {
    expect(parseProposalFromMessage(userMessage())).toEqual({ ok: true, proposal: PROPOSAL });
  });
  it("reads JSON from a text part", () => {
    expect(parseProposalFromMessage(userMessage([textPart(JSON.stringify(PROPOSAL))])).ok).toBe(true);
  });
  it("reports a message with no proposal", () => {
    expect(parseProposalFromMessage(userMessage([textPart("pay alice")]))).toEqual({
      ok: false,
      issues: ["message has no data part or JSON text part"],
    });
  });
});

describe("buildAgentCard", () => {
  const card = buildAgentCard("http://localhost:3001", "0.0.7");

  it("advertises the review_proposal skill over JSON-RPC", () => {
    expect(card.skills.map((s) => s.id)).toEqual([REVIEW_SKILL_ID]);
    expect(card.supportedInterfaces[0]).toMatchObject({
      url: "http://localhost:3001/a2a/jsonrpc",
      protocolBinding: "JSONRPC",
    });
  });

  it("contains no credentials", () => {
    expect(card.securitySchemes).toEqual({});
    expect(JSON.stringify(card)).not.toMatch(/0x[0-9a-f]{64}|private|secret/i);
  });
});
