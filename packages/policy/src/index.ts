// Pure policy functions — no I/O, no clock, no randomness. The LLM proposes;
// this package decides.
import { ALL_RULES } from "./rules";
import type { PolicyConfig, PolicyContext, PolicyDecision, Proposal, VerdictOutcome } from "./types";

export * from "./types";
export * from "./rules";
export * from "./schema";

const SEVERITY: Record<VerdictOutcome, number> = { ALLOW: 0, ESCALATE: 1, REJECT: 2 };

/** Combine rule outcomes: the most severe one wins. No outcomes means ALLOW. */
export function mostSevere(outcomes: readonly VerdictOutcome[]): VerdictOutcome {
  return outcomes.reduce<VerdictOutcome>((worst, o) => (SEVERITY[o] > SEVERITY[worst] ? o : worst), "ALLOW");
}

/** Run every rule and return the verdict plus the rules that fired. */
export function evaluatePolicy(proposal: Proposal, config: PolicyConfig, context: PolicyContext): PolicyDecision {
  const results = ALL_RULES.map((rule) => rule(proposal, config, context));
  const rulesFired = results
    .filter((r) => r.outcome !== "ALLOW")
    .sort((a, b) => SEVERITY[b.outcome] - SEVERITY[a.outcome]);
  return { outcome: mostSevere(results.map((r) => r.outcome)), rulesFired };
}
