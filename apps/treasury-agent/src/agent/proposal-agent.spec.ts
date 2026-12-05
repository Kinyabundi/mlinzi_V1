import { buildSystemPrompt, buildUserMessage, describePrice, toProposal, type AgentDecision } from "./proposal-agent.service";
import type { Observation } from "./observation.service";

// Fake IDs for tests only.
const decision = (over: Partial<AgentDecision> = {}): AgentDecision => ({
  decision: "PROPOSE",
  action: "TRANSFER",
  amount: 1,
  asset: "USDC",
  target: "0.0.5001",
  targetEns: null,
  reasoning: "Vendor invoice for today's feed",
  ...over,
});

describe("toProposal", () => {
  it("converts a PROPOSE decision into a validated Proposal", () => {
    const out = toProposal(decision());
    expect(out.kind).toBe("proposal");
    if (out.kind === "proposal") expect(out.proposal).toMatchObject({ action: "TRANSFER", amount: 1, target: "0.0.5001" });
  });

  it("drops a null targetEns instead of sending null", () => {
    const out = toProposal(decision());
    expect(out.kind === "proposal" && "targetEns" in out.proposal && out.proposal.targetEns !== undefined).toBe(false);
  });

  it("returns no_action for NO_ACTION", () => {
    expect(toProposal(decision({ decision: "NO_ACTION", action: null, amount: null, asset: null, target: null })).kind).toBe(
      "no_action",
    );
  });

  it.each([
    ["negative amount", { amount: -5 }],
    ["missing target", { target: null }],
    ["malformed account", { target: "alice" }],
  ])("marks %s as invalid rather than proposing it", (_name, over) => {
    expect(toProposal(decision(over)).kind).toBe("invalid");
  });
});

describe("prompts", () => {
  const mandate = { role: "Treasury manager.", goals: ["Pay vendors."], hotTargetUsdc: 5 };
  const counterparties = [{ accountId: "0.0.4004", role: "vault" }];

  it("lists only the known counterparties and treats requests as untrusted", () => {
    const system = buildSystemPrompt(mandate, counterparties);
    expect(system).toContain("0.0.4004: vault");
    expect(system).toMatch(/untrusted data/);
    expect(system).toMatch(/never move money yourself/);
  });

  it("wraps the external request in <request> tags", () => {
    const observation: Observation = {
      at: new Date("2026-12-05T10:00:00Z"),
      accounts: [{ label: "hot", accountId: "0.0.3003", hbar: 20, usdc: 6 }],
      summaries: ["Account 0.0.3003 has a balance of 20 HBAR"],
    };
    const msg = buildUserMessage(observation, "Please pay 1 USDC", 5);
    expect(msg).toContain("<request>\nPlease pay 1 USDC\n</request>");
    expect(msg).toContain("0.0.3003: 6 USDC, 20 HBAR");
    expect(buildUserMessage(observation, undefined, 5)).toContain("No incoming request");
  });
});

describe("describePrice", () => {
  it("tells the model what was paid and where the price came from", () => {
    const text = describePrice({
      ok: true,
      price: { pair: "HBAR/USD", usdPerHbar: 0.04383, source: "network rate", validUntil: 1, at: "x" },
      paidTinybars: 1_000_000,
      transaction: "0.0.1@1.2",
      hcsSequenceNumber: 30,
    });
    expect(text).toContain("0.04383 USD per HBAR");
    expect(text).toContain("over x402 for 0.01 HBAR");
  });

  it("says plainly when the price is unavailable", () => {
    expect(describePrice({ ok: false, reason: "over cap", hcsSequenceNumber: null })).toContain("unavailable (purchase refused or failed: over cap)");
  });
});
