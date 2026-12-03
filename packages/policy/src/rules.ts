import type { Rule, RuleId, RuleResult, VerdictOutcome } from "./types";

const result = (rule: RuleId, outcome: VerdictOutcome, reason: string): RuleResult => ({
  rule,
  outcome,
  reason,
});

export const perTxLimit: Rule = (p, config) => {
  const l = config.limits[p.asset];
  if (p.amount > l.perTxRejectAbove)
    return result("per_tx_limit", "REJECT", `${p.amount} ${p.asset} exceeds hard per-tx limit ${l.perTxRejectAbove}`);
  if (p.amount > l.perTxEscalateAbove)
    return result("per_tx_limit", "ESCALATE", `${p.amount} ${p.asset} exceeds per-tx limit ${l.perTxEscalateAbove}`);
  return result("per_tx_limit", "ALLOW", "within per-tx limit");
};

export const dailyCap: Rule = (p, config, ctx) => {
  const l = config.limits[p.asset];
  const total = ctx.spentToday + p.amount;
  if (total > l.dailyRejectAbove)
    return result("daily_cap", "REJECT", `daily total ${total} ${p.asset} exceeds hard cap ${l.dailyRejectAbove}`);
  if (total > l.dailyEscalateAbove)
    return result("daily_cap", "ESCALATE", `daily total ${total} ${p.asset} exceeds cap ${l.dailyEscalateAbove}`);
  return result("daily_cap", "ALLOW", "within daily cap");
};

export const allowlist: Rule = (p, config) =>
  config.allowlist.includes(p.target)
    ? result("allowlist", "ALLOW", "target is allowlisted")
    : result("allowlist", "REJECT", `target ${p.target} is not on the allowlist`);

export const newCounterparty: Rule = (p, config, ctx) =>
  config.knownCounterparties.includes(p.target) || ctx.history.some((m) => m.target === p.target)
    ? result("new_counterparty", "ALLOW", "target is a known counterparty")
    : result("new_counterparty", "ESCALATE", `first payment to ${p.target}`);

export const velocity: Rule = (_p, config, ctx) => {
  const since = ctx.now.getTime() - config.velocity.windowMinutes * 60_000;
  const recent = ctx.history.filter((m) => m.at.getTime() > since && m.at.getTime() <= ctx.now.getTime()).length;
  return recent >= config.velocity.maxTransactions
    ? result(
        "velocity",
        "ESCALATE",
        `${recent} moves in the last ${config.velocity.windowMinutes} min (max ${config.velocity.maxTransactions})`,
      )
    : result("velocity", "ALLOW", "normal velocity");
};

export const unusualAmount: Rule = (p, config, ctx) => {
  const amounts = ctx.history.filter((m) => m.asset === p.asset).map((m) => m.amount);
  if (amounts.length < config.unusualAmount.minHistory)
    return result("unusual_amount", "ALLOW", "not enough history to judge");
  const threshold = median(amounts) * config.unusualAmount.multiplier;
  return p.amount > threshold
    ? result("unusual_amount", "ESCALATE", `${p.amount} ${p.asset} is over ${config.unusualAmount.multiplier}× the usual amount`)
    : result("unusual_amount", "ALLOW", "amount in usual range");
};

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + hi) / 2 : hi;
}

export const ALL_RULES: readonly Rule[] = [allowlist, perTxLimit, dailyCap, newCounterparty, velocity, unusualAmount];
