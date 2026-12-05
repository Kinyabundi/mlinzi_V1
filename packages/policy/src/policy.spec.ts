import {
  ensIdentity,
  allowlist,
  dailyCap,
  evaluatePolicy,
  median,
  newCounterparty,
  PolicyConfigSchema,
  perTxLimit,
  unusualAmount,
  velocity,
  type PastMove,
  type PolicyConfig,
  type PolicyContext,
  type Proposal,
} from "./index";

// Test fixtures only — fake account IDs.
const KNOWN = "0.0.5001";
const FRESH = "0.0.5002";
const TRUSTED = "0.0.5003";
const VAULT = "0.0.5004";
const STRANGER = "0.0.9999";
const NOW = new Date("2026-12-03T12:00:00Z");

const config: PolicyConfig = {
  limits: {
    USDC: { perTxEscalateAbove: 10, perTxRejectAbove: 100, dailyEscalateAbove: 50, dailyRejectAbove: 200 },
    HBAR: { perTxEscalateAbove: 100, perTxRejectAbove: 1000, dailyEscalateAbove: 500, dailyRejectAbove: 2000 },
  },
  allowlist: [KNOWN, FRESH, TRUSTED, VAULT],
  knownCounterparties: [TRUSTED, VAULT],
  vaultAccounts: [VAULT],
  requireTargetEns: false,
  velocity: { windowMinutes: 10, maxTransactions: 3 },
  unusualAmount: { multiplier: 3, minHistory: 3 },
};

const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const move = (amount: number, minsAgo = 120, target = KNOWN): PastMove => ({
  amount,
  asset: "USDC",
  target,
  at: minutesAgo(minsAgo),
});

const proposal = (over: Partial<Proposal> = {}): Proposal => ({
  action: "TRANSFER",
  amount: 2,
  asset: "USDC",
  target: KNOWN,
  reasoning: "test",
  ...over,
});

const context = (over: Partial<PolicyContext> = {}): PolicyContext => ({
  now: NOW,
  spentToday: 0,
  history: [move(2), move(3), move(2)],
  ...over,
});

describe("evaluatePolicy", () => {
  it("ALLOWs a small payment to a known, allowlisted counterparty", () => {
    const d = evaluatePolicy(proposal(), config, context());
    expect(d.outcome).toBe("ALLOW");
    expect(d.rulesFired).toEqual([]);
  });

  it("ESCALATEs a payment above the per-tx limit", () => {
    const d = evaluatePolicy(proposal({ amount: 25 }), config, context());
    expect(d.outcome).toBe("ESCALATE");
    expect(d.rulesFired.map((r) => r.rule)).toContain("per_tx_limit");
  });

  it("REJECTs a payment to a non-allowlisted target", () => {
    const d = evaluatePolicy(proposal({ target: STRANGER }), config, context());
    expect(d.outcome).toBe("REJECT");
    expect(d.rulesFired[0]?.rule).toBe("allowlist");
  });

  it("REJECT outranks ESCALATE and lists the most severe rule first", () => {
    const d = evaluatePolicy(proposal({ amount: 150, target: STRANGER }), config, context());
    expect(d.outcome).toBe("REJECT");
    expect(d.rulesFired[0]?.outcome).toBe("REJECT");
    expect(d.rulesFired.some((r) => r.outcome === "ESCALATE")).toBe(true);
  });

  it("is deterministic for the same inputs", () => {
    const a = evaluatePolicy(proposal({ amount: 25 }), config, context());
    const b = evaluatePolicy(proposal({ amount: 25 }), config, context());
    expect(a).toEqual(b);
  });
});

describe("per_tx_limit", () => {
  it.each([
    [10, "ALLOW"],
    [10.01, "ESCALATE"],
    [100, "ESCALATE"],
    [100.01, "REJECT"],
  ] as const)("%d USDC → %s", (amount, outcome) => {
    expect(perTxLimit(proposal({ amount }), config, context()).outcome).toBe(outcome);
  });

  it("uses the limits for the proposal's asset", () => {
    expect(perTxLimit(proposal({ asset: "HBAR", amount: 50 }), config, context()).outcome).toBe("ALLOW");
  });
});

describe("daily_cap", () => {
  it("ALLOWs while today's total stays under the cap", () => {
    expect(dailyCap(proposal({ amount: 5 }), config, context({ spentToday: 45 })).outcome).toBe("ALLOW");
  });
  it("ESCALATEs when today's total passes the cap", () => {
    expect(dailyCap(proposal({ amount: 6 }), config, context({ spentToday: 45 })).outcome).toBe("ESCALATE");
  });
  it("REJECTs when today's total passes the hard cap", () => {
    expect(dailyCap(proposal({ amount: 5 }), config, context({ spentToday: 199 })).outcome).toBe("REJECT");
  });
});

describe("allowlist", () => {
  it("ALLOWs allowlisted targets and REJECTs others", () => {
    expect(allowlist(proposal(), config, context()).outcome).toBe("ALLOW");
    expect(allowlist(proposal({ target: STRANGER }), config, context()).outcome).toBe("REJECT");
  });
});

describe("new_counterparty", () => {
  it("ESCALATEs the first payment to an allowlisted but never-paid target", () => {
    const r = newCounterparty(proposal({ target: FRESH }), config, context());
    expect(r.outcome).toBe("ESCALATE");
    expect(evaluatePolicy(proposal({ target: FRESH }), config, context()).outcome).toBe("ESCALATE");
  });
  it("ALLOWs a target paid before", () => {
    expect(newCounterparty(proposal(), config, context()).outcome).toBe("ALLOW");
  });
  it("ALLOWs a pre-trusted counterparty with no history", () => {
    expect(newCounterparty(proposal({ target: TRUSTED }), config, context({ history: [] })).outcome).toBe("ALLOW");
  });
});

describe("velocity", () => {
  it("ESCALATEs when the window already holds the max number of moves", () => {
    const history = [move(2, 1), move(2, 4), move(2, 9)];
    expect(velocity(proposal(), config, context({ history })).outcome).toBe("ESCALATE");
  });
  it("ignores moves outside the window", () => {
    const history = [move(2, 1), move(2, 4), move(2, 11)];
    expect(velocity(proposal(), config, context({ history })).outcome).toBe("ALLOW");
  });
});

describe("unusual_amount", () => {
  it("ESCALATEs an amount far above the usual median", () => {
    // median 2, ×3 = 6; 7 is unusual but under the per-tx limit
    expect(unusualAmount(proposal({ amount: 7 }), config, context()).outcome).toBe("ESCALATE");
  });
  it("ALLOWs amounts in the usual range", () => {
    expect(unusualAmount(proposal({ amount: 6 }), config, context()).outcome).toBe("ALLOW");
  });
  it("does not fire without enough history", () => {
    expect(unusualAmount(proposal({ amount: 9 }), config, context({ history: [move(1)] })).outcome).toBe("ALLOW");
  });
  it("only compares against the same asset", () => {
    const history: PastMove[] = [1, 1, 1].map((a) => ({ ...move(a), asset: "HBAR" }));
    expect(unusualAmount(proposal({ amount: 9 }), config, context({ history })).outcome).toBe("ALLOW");
  });
});

describe("median", () => {
  it.each([
    [[], 0],
    [[5], 5],
    [[3, 1, 2], 2],
    [[4, 1, 3, 2], 2.5],
  ])("median(%j) = %d", (values, expected) => {
    expect(median(values)).toBe(expected);
  });
});

describe("PolicyConfigSchema", () => {
  it("accepts the test config", () => {
    expect(PolicyConfigSchema.safeParse(config).success).toBe(true);
  });
  it("requires known counterparties to be allowlisted", () => {
    expect(PolicyConfigSchema.safeParse({ ...config, knownCounterparties: [STRANGER] }).success).toBe(false);
  });
  it("rejects escalate thresholds above reject thresholds", () => {
    const bad = { ...config, limits: { ...config.limits, USDC: { ...config.limits.USDC, perTxEscalateAbove: 500 } } };
    expect(PolicyConfigSchema.safeParse(bad).success).toBe(false);
  });
});

describe("vault deposits", () => {
  const deposit = (amount: number, target = VAULT) => proposal({ action: "VAULT_DEPOSIT", amount, target });

  it("ALLOWs a large deposit into the vault: consolidation, not spending", () => {
    const d = evaluatePolicy(deposit(20), config, context({ spentToday: 199 }));
    expect(d.outcome).toBe("ALLOW");
    expect(d.rulesFired).toEqual([]);
  });

  it("REJECTs a VAULT_DEPOSIT aimed at anything but a vault", () => {
    const d = evaluatePolicy(deposit(2, KNOWN), config, context());
    expect(d.outcome).toBe("REJECT");
    expect(d.rulesFired[0]?.rule).toBe("vault_deposit_target");
  });

  it("does not let deposits count as spending history", () => {
    const history = [1, 1, 1].map((amount) => ({ action: "VAULT_DEPOSIT" as const, amount, asset: "USDC" as const, target: VAULT, at: minutesAgo(1) }));
    expect(velocity(proposal(), config, context({ history })).outcome).toBe("ALLOW");
    expect(unusualAmount(proposal({ amount: 7 }), config, context({ history })).outcome).toBe("ALLOW");
  });

  it("still applies limits to TRANSFERs to the vault address", () => {
    expect(perTxLimit(proposal({ amount: 25, target: VAULT }), config, context()).outcome).toBe("ESCALATE");
  });
});

describe("ens_identity", () => {
  const named = (over: Partial<Proposal> = {}) => proposal({ targetEns: "data.mlinzi.eth", ...over });

  it("ALLOWs when the target's ENS name verified", () => {
    const ens = { name: "data.mlinzi.eth", ok: true, reason: "consent valid" };
    expect(evaluatePolicy(named(), config, context({ ens })).outcome).toBe("ALLOW");
  });

  it("REJECTs when the ENS name does not list the target or the consent fails", () => {
    const ens = { name: "data.mlinzi.eth", ok: false, reason: "does not list 0xabc as a Hedera account" };
    const d = evaluatePolicy(named(), config, context({ ens }));
    expect(d.outcome).toBe("REJECT");
    expect(d.rulesFired[0]).toMatchObject({ rule: "ens_identity", reason: expect.stringContaining("does not list") });
  });

  it("REJECTs a named target that was never checked, or checked under another name", () => {
    expect(ensIdentity(named(), config, context()).outcome).toBe("REJECT");
    expect(ensIdentity(named(), config, context({ ens: { name: "evil.eth", ok: true, reason: "" } })).outcome).toBe("REJECT");
  });

  it("ESCALATEs an unnamed transfer only when ENS identity is required", () => {
    expect(ensIdentity(proposal(), config, context()).outcome).toBe("ALLOW");
    expect(ensIdentity(proposal(), { ...config, requireTargetEns: true }, context()).outcome).toBe("ESCALATE");
    expect(ensIdentity(proposal({ action: "VAULT_DEPOSIT", target: VAULT }), { ...config, requireTargetEns: true }, context()).outcome).toBe("ALLOW");
  });
});
