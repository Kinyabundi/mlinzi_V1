import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";

/**
 * The dashboard is read-only and public: it only ever sees these IDs.
 * Locally they are picked out of the monorepo's root .env (nothing else is
 * read from it, so private keys never enter this process); on Vercel they
 * come from project environment variables.
 */
const KEYS = [
  "HEDERA_NETWORK",
  "HEDERA_MIRROR_NODE_URL",
  "HCS_TOPIC_ID",
  "USDC_TOKEN_ID",
  "TREASURY_HOT_ACCOUNT_ID",
  "VAULT_ACCOUNT_ID",
  "DATA_AGENT_ACCOUNT_ID",
  "GUARDIAN_ACCOUNT_ID",
  "APPROVER_ACCOUNT_ID",
  "WALLETCONNECT_PROJECT_ID",
  "ENS_TEAM_NAME",
  "ENS_MANAGER_ADDRESS",
  "SEPOLIA_RPC_URL",
  "ENS_UNIVERSAL_RESOLVER",
] as const;

const id = z.string().regex(/^0\.0\.\d+$/);

export const DashboardConfigSchema = z.object({
  HEDERA_NETWORK: z.literal("testnet"),
  HEDERA_MIRROR_NODE_URL: z.url().refine((u) => new URL(u).hostname.includes("testnet"), "must be a testnet mirror node"),
  HCS_TOPIC_ID: id,
  USDC_TOKEN_ID: id,
  TREASURY_HOT_ACCOUNT_ID: id,
  VAULT_ACCOUNT_ID: id,
  DATA_AGENT_ACCOUNT_ID: id,
  GUARDIAN_ACCOUNT_ID: id,
  APPROVER_ACCOUNT_ID: id,
  /** Public by design (ships to the browser). Optional: without it, wallet signing is off. */
  WALLETCONNECT_PROJECT_ID: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  /** ENS on Sepolia: the team name and the manager address that writes agent records (both public). */
  ENS_TEAM_NAME: z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*\.eth$/).optional(),
  ENS_MANAGER_ADDRESS: z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional(),
  SEPOLIA_RPC_URL: z.url().optional(),
  /** Optional ENS Universal Resolver override (public contract address); blank = viem's default. */
  ENS_UNIVERSAL_RESOLVER: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined)
    .pipe(
      z
        .string()
        .regex(/^0x[0-9a-fA-F]{40}$/)
        .transform((v) => v as `0x${string}`)
        .optional(),
    ),
});
export type DashboardConfig = z.infer<typeof DashboardConfigSchema>;

function rootEnv(): Record<string, string | undefined> {
  const file = join(process.cwd(), "..", "..", ".env");
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

let cached: DashboardConfig | undefined;

export function dashboardConfig(): DashboardConfig {
  if (cached) return cached;
  const fromFile = rootEnv();
  const picked = Object.fromEntries(KEYS.map((k) => [k, process.env[k] ?? fromFile[k]]));
  const parsed = DashboardConfigSchema.safeParse(picked);
  if (!parsed.success) {
    const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Dashboard config invalid or missing: ${names}`);
  }
  cached = parsed.data;
  return cached;
}
