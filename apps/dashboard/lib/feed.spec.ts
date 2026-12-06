import type { DecisionLogEntry } from "@mlinzi/shared";
import { toFeed, toFeedMessage } from "./feed";
import type { LogItem } from "./decisions";

let seq = 0;
const item = (kind: DecisionLogEntry["kind"], service: string, data: Record<string, unknown>): LogItem => ({
  seq: ++seq,
  consensusTimestamp: `${1796475000 + seq}.000000001`,
  entry: { v: 1, kind, service, at: "2026-12-05T12:00:00.000Z", data },
});

describe("live feed", () => {
  it("turns one run into a conversation between the agents", () => {
    seq = 0;
    const feed = toFeed([
      item("STATE_CHANGE", "treasury-agent", { event: "run_started", request: "Invoice: 1 USDC" }),
      item("EXECUTION", "treasury-agent", { event: "x402_price_purchase", seller: "0.0.92", paidTinybars: 1_000_000, usdPerHbar: 0.0442, transactionId: "0.0.7@1.2" }),
      item("PROPOSAL", "guardian", { proposalId: "p", action: "TRANSFER", amount: 1, asset: "USDC", target: "0.0.92", reasoning: "pay invoice" }),
      item("VERDICT", "guardian", { proposalId: "p", outcome: "ALLOW", rulesFired: [] }),
      item("EXECUTION", "treasury-agent", { event: "allowed_move_executed", amount: 1, asset: "USDC", target: "0.0.92", transactionId: "0.0.90@3.4" }),
    ]);
    expect(feed.map((m) => `${m.from}>${m.to}`)).toEqual(["vendor>treasury", "treasury>data", "treasury>guardian", "guardian>treasury", "treasury>hedera"]);
    expect(feed[1]).toMatchObject({ text: "Paid 0.01 HBAR to", account: "0.0.92", detail: "For the HBAR/USD price. Answer: 1 HBAR = $0.0442" });
    expect(feed[1]?.link?.href).toBe("https://hashscan.io/testnet/transaction/0.0.7-1-2");
    expect(feed[3]).toMatchObject({ text: "ALLOW", tone: "ok" });
  });

  it("shows the peers the agent found on ENS", () => {
    const [m] = toFeed([
      item("STATE_CHANGE", "treasury-agent", {
        event: "agents_discovered",
        guardian: { ens: "guardian.t.eth", endpoint: "https://g/.well-known/agent-card.json", accountId: "0.0.1" },
        data: { ens: "data.t.eth", endpoint: null, accountId: null },
      }),
    ]);
    expect(m).toMatchObject({ via: "ENS · Sepolia", text: "Found my peers on ENS." });
    expect(m?.detail).toBe("guardian.t.eth → A2A Agent Card https://g/.well-known/agent-card.json (0.0.1) · data.t.eth → x402 endpoint not published");
  });

  it("flags a simulated compromise", () => {
    const [m] = toFeed([item("STATE_CHANGE", "treasury-agent", { event: "simulated_compromise", proposal: {} })]);
    expect(m).toMatchObject({ via: "simulation", tone: "fail" });
  });

  it("shows Claude declining and the escalation path", () => {
    seq = 0;
    const [no, verdict, ask] = toFeed([
      item("STATE_CHANGE", "treasury-agent", { event: "agent_decision", decision: "NO_ACTION", reasoning: "already paid via x402" }),
      item("VERDICT", "guardian", { proposalId: "e", outcome: "ESCALATE", rulesFired: [{ rule: "per_tx_limit", outcome: "ESCALATE", reason: "15 USDC exceeds per-tx limit 10" }] }),
      item("STATE_CHANGE", "guardian", { event: "approval_requested", scheduleId: "0.0.500" }),
    ]);
    expect(no).toMatchObject({ from: "claude", text: "No action.", detail: "“already paid via x402”" });
    expect(verdict).toMatchObject({ tone: "wait", detail: "15 USDC exceeds per-tx limit 10" });
    expect(ask).toMatchObject({ to: "human", tone: "wait" });
  });

  it("skips entries it doesn't understand or that are malformed", () => {
    seq = 0;
    expect(toFeedMessage(item("SYSTEM", "scripts", { event: "topic_created" }))).toBeNull();
    expect(toFeedMessage(item("PROPOSAL", "guardian", { amount: "lots" }))).toBeNull();
    expect(toFeedMessage({ seq: 99, consensusTimestamp: "1.0", entry: null })).toBeNull();
  });
});
