import { z } from "zod";
import type { PolicyConfig } from "./types";

const limits = z
  .object({
    perTxEscalateAbove: z.number().nonnegative(),
    perTxRejectAbove: z.number().nonnegative(),
    dailyEscalateAbove: z.number().nonnegative(),
    dailyRejectAbove: z.number().nonnegative(),
  })
  .refine((l) => l.perTxEscalateAbove <= l.perTxRejectAbove, "perTxEscalateAbove must be <= perTxRejectAbove")
  .refine((l) => l.dailyEscalateAbove <= l.dailyRejectAbove, "dailyEscalateAbove must be <= dailyRejectAbove");

const accountId = z.string().regex(/^0\.0\.\d+$/);

/** Validates a PolicyConfig loaded from JSON + env. */
export const PolicyConfigSchema = z
  .object({
    limits: z.object({ HBAR: limits, USDC: limits }),
    allowlist: z.array(accountId),
    knownCounterparties: z.array(accountId),
    vaultAccounts: z.array(accountId),
    requireTargetEns: z.boolean(),
    velocity: z.object({ windowMinutes: z.number().positive(), maxTransactions: z.number().int().positive() }),
    unusualAmount: z.object({ multiplier: z.number().gt(1), minHistory: z.number().int().nonnegative() }),
  })
  .refine(
    (c) => c.knownCounterparties.every((k) => c.allowlist.includes(k)),
    "every known counterparty must also be on the allowlist",
  )
  .refine((c) => c.vaultAccounts.every((v) => c.allowlist.includes(v)), "every vault must also be on the allowlist") satisfies z.ZodType<PolicyConfig>;

/** Policy limits as stored in a JSON file — account lists come from env. */
export const PolicyLimitsFileSchema = z.object({
  limits: z.object({ HBAR: limits, USDC: limits }),
  requireTargetEns: z.boolean().default(false),
  velocity: z.object({ windowMinutes: z.number().positive(), maxTransactions: z.number().int().positive() }),
  unusualAmount: z.object({ multiplier: z.number().gt(1), minHistory: z.number().int().nonnegative() }),
});
