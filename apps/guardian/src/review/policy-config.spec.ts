import type { GuardianConfig } from "@mlinzi/shared";
import { loadPolicyConfig } from "./policy-config";
import { startOfUtcDay } from "./review.service";

const config = {
  POLICY_ALLOWLIST: ["0.0.10", "0.0.11"],
  POLICY_KNOWN_COUNTERPARTIES: ["0.0.10"],
} as GuardianConfig;

describe("loadPolicyConfig", () => {
  it("combines the committed policy.json with account lists from env", () => {
    const policy = loadPolicyConfig(config);
    expect(policy.allowlist).toEqual(["0.0.10", "0.0.11"]);
    expect(policy.knownCounterparties).toEqual(["0.0.10"]);
    expect(policy.limits.USDC.perTxEscalateAbove).toBeLessThan(policy.limits.USDC.perTxRejectAbove);
  });

  it("refuses known counterparties that are not allowlisted", () => {
    expect(() => loadPolicyConfig({ ...config, POLICY_KNOWN_COUNTERPARTIES: ["0.0.99"] })).toThrow();
  });
});

describe("startOfUtcDay", () => {
  it("truncates to midnight UTC", () => {
    expect(startOfUtcDay(new Date("2026-12-03T23:59:59Z")).toISOString()).toBe("2026-12-03T00:00:00.000Z");
  });
});
