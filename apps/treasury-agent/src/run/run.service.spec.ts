import type { GuardianVerdict, TreasuryAgentConfig } from "@mlinzi/shared";
import type { DiscoveryService } from "../agent/discovery.service";
import type { ObservationService } from "../agent/observation.service";
import type { ProposalAgent, ProposalOutcome } from "../agent/proposal-agent.service";
import type { ExecutorService } from "../executor/executor.service";
import type { GuardianClient, GuardianReply } from "../guardian-client/guardian-client.service";
import type { PricePurchaseService } from "../market/price-purchase.service";
import type { HederaClient } from "@mlinzi/hedera";
import { RunService } from "./run.service";

const logDecision = jest.fn().mockResolvedValue({ sequenceNumber: 1 });
jest.mock("@mlinzi/hedera", () => ({
  ...jest.requireActual<object>("@mlinzi/hedera"),
  logDecision: (...args: unknown[]) => logDecision(...args),
}));

const loggedEvents = () => logDecision.mock.calls.map((c) => (c[2] as { data: { event: string } }).data.event);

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

beforeEach(() => logDecision.mockClear());

function setup(outcome: ProposalOutcome, reply?: Partial<GuardianReply>) {
  const observation = { observe: jest.fn().mockResolvedValue({ at: new Date(), accounts: [], summaries: [] }) };
  const agent = { decide: jest.fn().mockResolvedValue(outcome) };
  const guardian = {
    review: jest.fn().mockResolvedValue({ taskId: "t1", state: 3, message: undefined, verdict: verdict("ALLOW"), ...reply }),
  };
  const executor = { act: jest.fn().mockResolvedValue({ kind: "executed", transactionId: "tx", transactionUrl: "u", status: "SUCCESS", hcsSequenceNumber: 9 }) };
  const peer = (ens: string) => ({ ens, accountId: "0.0.9", endpoint: `https://${ens}/`, paysIn: null });
  const discovery = { fleet: jest.fn().mockResolvedValue({ guardian: peer("guardian.t.eth"), data: peer("data.t.eth"), resolvedAt: 0 }) };
  const market = { buyPrice: jest.fn().mockResolvedValue({ ok: false, reason: "test", hcsSequenceNumber: null }) };
  const runs = new RunService(
    observation as unknown as ObservationService,
    agent as unknown as ProposalAgent,
    guardian as unknown as GuardianClient,
    executor as unknown as ExecutorService,
    market as unknown as PricePurchaseService,
    { AGENT_INTERVAL_MINUTES: 0, HCS_TOPIC_ID: "0.0.7" } as TreasuryAgentConfig,
    {} as HederaClient,
    discovery as unknown as DiscoveryService,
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
    expect(loggedEvents()).toEqual(["run_started", "agents_discovered", "agent_decision"]);
  });

  it("still returns the report when HCS logging fails", async () => {
    logDecision.mockRejectedValueOnce(new Error("hcs down"));
    const { runs } = setup({ kind: "no_action", reasoning: "nothing to do" });
    await expect(runs.runOnce()).resolves.toMatchObject({ agent: { decision: "NO_ACTION" } });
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
