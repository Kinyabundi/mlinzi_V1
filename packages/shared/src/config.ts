import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * Zod-validated configuration. Every key and secret in Mlinzi is read through
 * here. Rules:
 *  - testnet only: any other network is refused;
 *  - fail fast: a missing or malformed variable throws at startup;
 *  - error messages name the variable, never its value.
 */

// ---------- field validators ----------

/** Non-empty string; blank values from .env.example count as missing. */
const required = () => z.string().trim().min(1, { message: "is required", abort: true });

const entityId = (kind: string) =>
  required().regex(/^0\.0\.\d+$/, `must be a Hedera ${kind} ID like 0.0.1234`);

const hexKey = (kind: string) =>
  required().regex(/^(0x)?[0-9a-fA-F]{64,}$/, `must be a hex-encoded ${kind} (raw or DER)`);

const port = (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback);

const httpUrl = () => required().pipe(z.url({ protocol: /^https?$/, message: "must be an http(s) URL" }));

// ---------- fragments (one per concern) ----------

export const hederaNetworkFields = {
  HEDERA_NETWORK: z.literal("testnet", { message: "must be 'testnet' — Mlinzi is testnet-only" }),
  HEDERA_MIRROR_NODE_URL: httpUrl().refine(
    (u) => new URL(u).hostname.includes("testnet"),
    "must point at a testnet mirror node",
  ),
  USDC_TOKEN_ID: entityId("token"),
};

export const operatorFields = {
  HEDERA_OPERATOR_ID: entityId("account"),
  HEDERA_OPERATOR_KEY: hexKey("private key"),
};

export const hcsFields = {
  HCS_TOPIC_ID: entityId("topic"),
};

export const databaseFields = {
  DATABASE_URL: required().regex(/^postgres(ql)?:\/\//, "must be a postgresql:// connection URL"),
};

/** The treasury's account ID alone — for services that must not hold its key. */
export const treasuryAccountIdField = {
  TREASURY_HOT_ACCOUNT_ID: entityId("account"),
};

export const treasuryAccountFields = {
  ...treasuryAccountIdField,
  TREASURY_HOT_PRIVATE_KEY: hexKey("private key"),
};

/** Comma-separated Hedera account IDs, e.g. "0.0.1,0.0.2". Blank means empty list. */
const accountIdList = () =>
  z
    .string()
    .default("")
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.string().regex(/^0\.0\.\d+$/, "must be comma-separated Hedera account IDs")));

export const policyListFields = {
  /** Accounts the treasury may pay at all. Everything else is rejected. */
  POLICY_ALLOWLIST: accountIdList(),
  /** Allowlisted accounts trusted from day one (no new-counterparty escalation). */
  POLICY_KNOWN_COUNTERPARTIES: accountIdList(),
};

export const vaultFields = {
  VAULT_ACCOUNT_ID: entityId("account"),
  APPROVER_ACCOUNT_ID: entityId("account"),
  APPROVER_PUBLIC_KEY: hexKey("public key"),
};

export const guardianAccountFields = {
  GUARDIAN_ACCOUNT_ID: entityId("account"),
  GUARDIAN_PRIVATE_KEY: hexKey("private key"),
};

export const dataAgentAccountFields = {
  DATA_AGENT_ACCOUNT_ID: entityId("account"),
  DATA_AGENT_PRIVATE_KEY: hexKey("private key"),
};

export const llmFields = {
  ANTHROPIC_API_KEY: required(),
};

export const x402Fields = {
  X402_FACILITATOR_URL: httpUrl(),
  X402_API_KEY: z.string().trim().optional(),
  X402_MAX_AUTO_PAY_USD: z.coerce.number().positive().max(1, "must be at most 1 (USD)").default(1),
};

/** The buyer side only needs its cap; it never talks to the facilitator itself. */
export const x402BuyerFields = {
  X402_MAX_AUTO_PAY_USD: x402Fields.X402_MAX_AUTO_PAY_USD,
};

/**
 * Optional override for ENS's Universal Resolver on Sepolia. Blank = viem's
 * default (ENS's canonical proxy). Set it when that proxy can't see ENSv2 names.
 */
const ensUniversalResolverField = {
  ENS_UNIVERSAL_RESOLVER: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined)
    .pipe(
      z
        .string()
        .regex(/^0x[0-9a-fA-F]{40}$/, "must be a 0x-prefixed contract address")
        .transform((v) => v as `0x${string}`)
        .optional(),
    ),
};

export const ensFields = {
  ...ensUniversalResolverField,
  SEPOLIA_RPC_URL: httpUrl(),
  ENS_TEAM_NAME: required().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*\.eth$/, "must be an ENS name ending in .eth"),
};

// ---------- per-consumer schemas ----------
// Day 1 needs only what is required here; later tasks extend these with the
// llm / x402 / ens / vault fragments as each feature lands.

/** scripts/create-agent-accounts.ts, create-hcs-topic.ts — run before agent IDs exist. */
export const operatorConfigSchema = z.object({
  ...hederaNetworkFields,
  ...operatorFields,
});

export const guardianConfigSchema = z.object({
  ...hederaNetworkFields,
  ...guardianAccountFields,
  ...treasuryAccountIdField,
  ...hcsFields,
  ...databaseFields,
  ...policyListFields,
  /** Source of escalated moves (2-of-2 agent + approver). */
  VAULT_ACCOUNT_ID: entityId("account"),
  /** For verifying counterparties' ENS names (ENSIP-28) on Sepolia. */
  SEPOLIA_RPC_URL: httpUrl(),
  ...ensUniversalResolverField,
  GUARDIAN_PORT: port(3001),
  /** Public base URL, advertised in the Agent Card. */
  GUARDIAN_URL: httpUrl(),
});

export const treasuryAgentConfigSchema = z.object({
  ...hederaNetworkFields,
  ...treasuryAccountFields,
  ...hcsFields,
  ...llmFields,
  TREASURY_AGENT_PORT: port(3002),
  /** If set, POST /run requires `Authorization: Bearer <RUN_TOKEN>` (set it on any public deploy). */
  RUN_TOKEN: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined) // blank = unset
    .pipe(z.string().min(16, "must be at least 16 characters").optional()),
  /** Peers are discovered from ENS (<role>.ENS_TEAM_NAME); these URLs are only fallbacks. */
  ...ensFields,
  GUARDIAN_URL: httpUrl().optional(),
  /** Counterparties the agent knows about (it may propose only to these). */
  VAULT_ACCOUNT_ID: entityId("account"),
  DATA_AGENT_ACCOUNT_ID: entityId("account"),
  /** Minutes between scheduled runs; 0 disables the loop (manual trigger only). */
  AGENT_INTERVAL_MINUTES: z.coerce.number().int().min(0).default(0),
  /**
   * Demo only: a real testnet account that is NOT on the guardian's allowlist,
   * used by the "new vendor" and "fooled agent" scenarios. Blank = unset.
   */
  DEMO_UNKNOWN_VENDOR_ACCOUNT_ID: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined)
    .pipe(entityId("account").optional()),
  /** Fallback for the data agent's price endpoint if ENS has none. */
  DATA_AGENT_URL: httpUrl().optional(),
  ...x402BuyerFields,
});

/** apps/data-agent — sells a price feed over x402, paid to its own account. */
export const dataAgentConfigSchema = z.object({
  ...hederaNetworkFields,
  DATA_AGENT_ACCOUNT_ID: entityId("account"),
  X402_FACILITATOR_URL: httpUrl(),
  DATA_AGENT_PORT: port(3003),
  /** Price per request in tinybars (1 HBAR = 100,000,000). Default 0.01 HBAR. */
  X402_PRICE_TINYBARS: z.coerce.number().int().positive().default(1_000_000),
});

export type OperatorConfig = z.infer<typeof operatorConfigSchema>;
export type GuardianConfig = z.infer<typeof guardianConfigSchema>;
export type TreasuryAgentConfig = z.infer<typeof treasuryAgentConfigSchema>;
export type DataAgentConfig = z.infer<typeof dataAgentConfigSchema>;

// ---------- loading ----------

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/**
 * Validate `env` against `schema`. Throws ConfigError listing every bad
 * variable by name. Values are never included in the message.
 */
export function loadConfig<S extends z.ZodType>(
  schema: S,
  env: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;

  const lines = result.error.issues.map((issue) => {
    const name = issue.path.map(String).join(".") || "(config)";
    return `  - ${name}: ${issue.code === "invalid_type" ? "is required" : issue.message}`;
  });
  throw new ConfigError(`Invalid configuration:\n${lines.join("\n")}`);
}

/**
 * Load the nearest .env (walking up from `startDir`) into process.env using
 * Node's built-in loader. Does nothing if none is found (e.g. on a host that
 * injects env vars directly). Returns the path loaded, if any.
 */
export function loadDotEnv(startDir: string = process.cwd()): string | undefined {
  let dir = startDir;
  for (;;) {
    const candidate = join(dir, ".env");
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}
