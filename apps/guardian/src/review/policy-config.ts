import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PolicyConfigSchema, PolicyLimitsFileSchema, type PolicyConfig } from "@mlinzi/policy";
import type { GuardianConfig } from "@mlinzi/shared";

/** apps/guardian/policy.json — limits only; same path from src/ (tests) and dist/ (runtime). */
export const POLICY_FILE = join(__dirname, "..", "..", "policy.json");

/**
 * Policy = limits from policy.json + account lists from env.
 * Account IDs are never hard-coded (ENS track rule).
 */
export function loadPolicyConfig(config: GuardianConfig, file: string = POLICY_FILE): PolicyConfig {
  const limits = PolicyLimitsFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  return PolicyConfigSchema.parse({
    ...limits,
    allowlist: config.POLICY_ALLOWLIST,
    knownCounterparties: config.POLICY_KNOWN_COUNTERPARTIES,
    vaultAccounts: [config.VAULT_ACCOUNT_ID],
  });
}
