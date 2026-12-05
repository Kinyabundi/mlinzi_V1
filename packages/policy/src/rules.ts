import type { PolicyConfig, Proposal, Rule, RuleId, RuleResult, VerdictOutcome } from "./types";

const result = (rule: RuleId, outcome: VerdictOutcome, reason: string): RuleResult => ({
  rule,
  outcome,
  reason,
});

/** A deposit into our own vault: consolidation, not spending. */
export const isVaultDeposit = (p: Proposal, config: PolicyConfig) =>
  p.action === "VAULT_DEPOSIT" && config.vaultAccounts.includes(p.target);

/** Wraps a spending rule so it doesn't apply to deposits into the vault. */
const spending =
  (id: RuleId, rule: Rule): Rule =>
  (p, config, ctx) =>
    isVaultDeposit(p, config) ? result(id, "ALLOW", "deposit into the treasury vault is not spending") : rule(p, config, ctx);

/** The target's ENS identity must verify; unverified transfers need a human if configured so. */
export const ensIdentity: Rule = (p, config, ctx) => {
  if (p.targetEns) {
    if (!ctx.ens || ctx.ens.name !== p.targetEns) return result("ens_identity", "REJECT", `ENS name ${p.targetEns} was not verified`);
    return ctx.ens.ok
      ? result("ens_identity", "ALLOW", `${p.targetEns} verified: ${ctx.ens.reason}`)
      : result("ens_identity", "REJECT", `${p.targetEns}: ${ctx.ens.reason}`);
  }
  if (config.requireTargetEns && p.action === "TRANSFER") {
    return result("ens_identity", "ESCALATE", "counterparty has no verified ENS identity");
  }
  return result("ens_identity", "ALLOW", "no ENS identity required");
};

export const vaultDepositTarget: Rule = (p, config) =>
  p.action !== "VAULT_DEPOSIT" || config.vaultAccounts.includes(p.target)
    ? result("vault_deposit_target", "ALLOW", "target is consistent with the action")
    : result("vault_deposit_target", "REJECT", `VAULT_DEPOSIT target ${p.target} is not a treasury vault`);

export const perTxLimit: Rule = spending("per_tx_limit", (p, config) => {
  const l = config.limits[p.asset];
  if (p.amount > l.perTxRejectAbove)
    return result("per_tx_limit", "REJECT", `${p.amount} ${p.asset} exceeds hard per-tx limit ${l.perTxRejectAbove}`);
  if (p.amount > l.perTxEscalateAbove)
    return result("per_tx_limit", "ESCALATE", `${p.amount} ${p.asset} exceeds per-tx limit ${l.perTxEscalateAbove}`);
  return result("per_tx_limit", "ALLOW", "within per-tx limit");
});

export const dailyCap: Rule = spending("daily_cap", (p, config, ctx) => {
  const l = config.limits[p.asset];
  const total = ctx.spentToday + p.amount;
  if (total > l.dailyRejectAbove)
    return result("daily_cap", "REJECT", `daily total ${total} ${p.asset} exceeds hard cap ${l.dailyRejectAbove}`);
  if (total > l.dailyEscalateAbove)
    return result("daily_cap", "ESCALATE", `daily total ${total} ${p.asset} exceeds cap ${l.dailyEscalateAbove}`);
  return result("daily_cap", "ALLOW", "within daily cap");
});

export const allowlist: Rule = (p, config) =>
  config.allowlist.includes(p.target)
    ? result("allowlist", "ALLOW", "target is allowlisted")
    : result("allowlist", "REJECT", `target ${p.target} is not on the allowlist`);

export const newCounterparty: Rule = (p, config, ctx) =>
  config.knownCounterparties.includes(p.target) || ctx.history.some((m) => m.target === p.target)
    ? result("new_counterparty", "ALLOW", "target is a known counterparty")
    : result("new_counterparty", "ESCALATE", `first payment to ${p.target}`);

const isSpend = (m: { action?: Proposal["action"] }) => m.action !== "VAULT_DEPOSIT";

export const velocity: Rule = spending("velocity", (_p, config, ctx) => {
  const since = ctx.now.getTime() - config.velocity.windowMinutes * 60_000;
  const recent = ctx.history.filter((m) => isSpend(m) && m.at.getTime() > since && m.at.getTime() <= ctx.now.getTime()).length;
  return recent >= config.velocity.maxTransactions
    ? result(
        "velocity",
        "ESCALATE",
        `${recent} moves in the last ${config.velocity.windowMinutes} min (max ${config.velocity.maxTransactions})`,
      )
    : result("velocity", "ALLOW", "normal velocity");
});

export const unusualAmount: Rule = spending("unusual_amount", (p, config, ctx) => {
  const amounts = ctx.history.filter((m) => isSpend(m) && m.asset === p.asset).map((m) => m.amount);
  if (amounts.length < config.unusualAmount.minHistory)
    return result("unusual_amount", "ALLOW", "not enough history to judge");
  const threshold = median(amounts) * config.unusualAmount.multiplier;
  return p.amount > threshold
    ? result("unusual_amount", "ESCALATE", `${p.amount} ${p.asset} is over ${config.unusualAmount.multiplier}× the usual amount`)
    : result("unusual_amount", "ALLOW", "amount in usual range");
});

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + hi) / 2 : hi;
}

export const ALL_RULES: readonly Rule[] = [
  ensIdentity,
  vaultDepositTarget,
  allowlist,
  perTxLimit,
  dailyCap,
  newCounterparty,
  velocity,
  unusualAmount,
];
