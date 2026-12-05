import type { GuardianVerdict, TreasuryAgentConfig } from "@mlinzi/shared";
import type { ObservationService } from "../agent/observation.service";
import type { ProposalAgent, ProposalOutcome } from "../agent/proposal-agent.service";
import type { ExecutorService } from "../executor/executor.service";
import type { GuardianClient, GuardianReply } from "../guardian-client/guardian-client.service";
import type { PricePurchaseService } from "../market/price-purchase.service";
import { RunService } from "./run.service";

const PROPOSAL = { action: "TRANSFER" as const, amount: 1, asset: "USDC" as const, target: "0.0.5001", reasoning: "invoice" };

const verdict = (outcome: GuardianVerdict["outcome"]): GuardianVerdict => ({
  outcome,
  proposalId: "p1",
  rulesFired: [],
  hcs: {
    topicId: "0.0.7",
    proposalSequenceNumber: 1,
    verdictSequenceNumber: 2,
    verdictTransactionId: "x",
    topicUrl: "u",
    verdictTransactionUrl: "u",
  },
});

function setup(outcome: ProposalOutcome, reply?: Partial<GuardianReply>) {
  const observation = { observe: jest.fn().mockResolvedValue({ at: new Date(), accounts: [], summaries: [] }) };
  const agent = { decide: jest.fn().mockResolvedValue(outcome) };
  const guardian = {
    review: jest.fn().mockResolvedValue({ taskId: "t1", state: 3, message: undefined, verdict: verdict("ALLOW"), ...reply }),
  };
  const executor = { act: jest.fn().mockResolvedValue({ kind: "executed", transactionId: "tx", transactionUrl: "u", status: "SUCCESS", hcsSequenceNumber: 9 }) };
  const market = { buyPrice: jest.fn().mockResolvedValue({ ok: false, reason: "test", hcsSequenceNumber: null }) };
  const runs = new RunService(
    observation as unknown as ObservationService,
    agent as unknown as ProposalAgent,
    guardian as unknown as GuardianClient,
    executor as unknown as ExecutorService,
    market as unknown as PricePurchaseService,
    { AGENT_INTERVAL_MINUTES: 0 } as TreasuryAgentConfig,
  );
  return { runs, guardian, executor };
}

describe("RunService", () => {
  it("sends a proposal to the guardian and executes only after its verdict", async () => {
    const { runs, guardian, executor } = setup({ kind: "proposal", proposal: PROPOSAL, decision: {} as never });
    const report = await runs.runOnce("pay invoice");
    expect(guardian.review).toHaveBeenCalledWith(PROPOSAL);
    expect(executor.act).toHaveBeenCalledWith(PROPOSAL, verdict("ALLOW"), "t1");
    expect(report.execution?.kind).toBe("executed");
  });

  it("does not contact the guardian when the agent proposes nothing", async () => {
    const { runs, guardian, executor } = setup({ kind: "no_action", reasoning: "nothing to do" });
    const report = await runs.runOnce();
    expect(guardian.review).not.toHaveBeenCalled();
    expect(executor.act).not.toHaveBeenCalled();
    expect(report.agent.decision).toBe("NO_ACTION");
  });

  it("never moves funds without a verdict", async () => {
    const { runs, executor } = setup({ kind: "proposal", proposal: PROPOSAL, decision: {} as never }, { verdict: undefined, state: 4 });
    const report = await runs.runOnce();
    expect(executor.act).not.toHaveBeenCalled();
    expect(report.execution).toBeUndefined();
  });

  it("refuses overlapping runs", async () => {
    const { runs } = setup({ kind: "no_action", reasoning: "x" });
    const first = runs.runOnce();
    await expect(runs.runOnce()).rejects.toThrow(/already in progress/);
    await first;
  });
});
