import type { DecisionLogEntry } from "@mlinzi/shared";
import { collectPurchases, groupDecisions, summarize, type LogItem } from "./decisions";

// Mirrors the real sequence on the topic (IDs shortened).
let seq = 0;
const item = (kind: DecisionLogEntry["kind"], service: string, data: Record<string, unknown>): LogItem => {
  seq++;
  return {
    seq,
    consensusTimestamp: `${1796475000 + seq}.000000001`,
    entry: { v: 1, kind, service, at: "2026-12-05T12:00:00.000Z", data },
  };
};

const P = (id: string, amount: number, target = "0.0.92") =>
  item("PROPOSAL", "guardian", { proposalId: id, action: "TRANSFER", amount, asset: "USDC", target, reasoning: `r-${id}` });

function scenario(): LogItem[] {
  seq = 0;
  return [
    item("SYSTEM", "scripts", { event: "topic_created" }),
    P("allow", 1),
    item("VERDICT", "guardian", { proposalId: "allow", outcome: "ALLOW", rulesFired: [] }),
    item("EXECUTION", "treasury-agent", { proposalId: "allow", event: "allowed_move_executed", status: "SUCCESS", transactionId: "0.0.90@1.1" }),
    P("esc", 12),
    item("VERDICT", "guardian", { proposalId: "esc", outcome: "ESCALATE", rulesFired: [{ rule: "per_tx_limit", outcome: "ESCALATE", reason: "12 > 10" }] }),
    item("STATE_CHANGE", "guardian", { proposalId: "esc", event: "approval_requested", scheduleId: "0.0.500" }),
    item("STATE_CHANGE", "treasury-agent", { proposalId: "esc", event: "agent_cosigned", scheduleId: "0.0.500" }),
    item("STATE_CHANGE", "guardian", { proposalId: "esc", event: "approval_executed", scheduleId: "0.0.500", transactionId: "0.0.91-1-2" }),
    P("rej", 1, "0.0.666"),
    item("VERDICT", "guardian", { proposalId: "rej", outcome: "REJECT", rulesFired: [{ rule: "allowlist", outcome: "REJECT", reason: "not allowlisted" }] }),
    P("open", 15),
    item("VERDICT", "guardian", { proposalId: "open", outcome: "ESCALATE", rulesFired: [] }),
    item("STATE_CHANGE", "guardian", { proposalId: "open", event: "approval_requested", scheduleId: "0.0.501" }),
    item("STATE_CHANGE", "guardian", { event: "invalid_proposal", a2aTaskId: "t-bad", issues: ["amount: too small"] }),
    item("EXECUTION", "treasury-agent", { event: "x402_price_purchase", paidTinybars: 1_000_000, usdPerHbar: 0.0438, transactionId: "0.0.7@1.2" }),
    item("EXECUTION", "treasury-agent", { event: "x402_payment_refused", reason: "over cap" }),
    { seq: 99, consensusTimestamp: "1796476000.0", entry: null }, // junk on the public topic
  ];
}

describe("groupDecisions", () => {
  const decisions = groupDecisions(scenario());
  const byKey = Object.fromEntries(decisions.map((d) => [d.key, d]));

  it("makes one decision per proposal, newest first, skipping SYSTEM and junk", () => {
    expect(decisions.map((d) => d.key)).toEqual(["task:t-bad", "open", "rej", "esc", "allow"]);
  });

  it("follows an allowed move to execution", () => {
    expect(byKey.allow).toMatchObject({ outcome: "ALLOW", movedTxId: "0.0.90@1.1" });
    expect(byKey.allow?.steps.map((s) => s.tone)).toEqual(["neutral", "ok", "ok"]);
  });

  it("follows an escalation through both signatures", () => {
    expect(byKey.esc?.approval).toMatchObject({ scheduleId: "0.0.500", status: "EXECUTED", agentCosigned: true });
    expect(byKey.esc?.rules[0]?.rule).toBe("per_tx_limit");
    expect(byKey.esc?.movedTxId).toBe("0.0.91-1-2");
  });

  it("keeps an unsigned escalation pending", () => {
    expect(byKey.open?.approval?.status).toBe("PENDING");
    expect(byKey.open?.approval?.agentCosigned).toBe(false);
  });

  it("records rejections and invalid input without any movement", () => {
    expect(byKey.rej).toMatchObject({ outcome: "REJECT" });
    expect(byKey.rej?.movedTxId).toBeUndefined();
    expect(byKey["task:t-bad"]).toMatchObject({ outcome: "INVALID" });
  });

  it("links every step to HashScan by consensus timestamp", () => {
    expect(byKey.allow?.steps[0]?.link).toMatch(/^https:\/\/hashscan\.io\/testnet\/transaction\/\d+\.\d+$/);
  });

  it("is order-independent", () => {
    expect(groupDecisions([...scenario()].reverse())).toEqual(groupDecisions(scenario()));
  });
});

describe("collectPurchases", () => {
  it("collects x402 purchases and refusals, newest first, outside the decisions", () => {
    const purchases = collectPurchases(scenario());
    expect(purchases.map((p) => [p.ok, p.paidHbar, p.reason])).toEqual([
      [false, null, "over cap"],
      [true, 0.01, null],
    ]);
    expect(groupDecisions(scenario()).some((d) => d.key.startsWith("seq:"))).toBe(false);
  });
});

describe("summarize", () => {
  it("counts outcomes, USDC paid out, and HBAR spent on data", () => {
    const items = scenario();
    expect(summarize(groupDecisions(items), collectPurchases(items))).toEqual({
      allowed: 1,
      escalated: 2,
      rejected: 2,
      pending: 1,
      paidOutUsdc: 13,
      x402Hbar: 0.01,
    });
  });
});
