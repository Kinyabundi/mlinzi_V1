// Pure policy functions — no I/O. Rules arrive in Day 1, task 4.

export type VerdictOutcome = "ALLOW" | "ESCALATE" | "REJECT";

const SEVERITY: Record<VerdictOutcome, number> = { ALLOW: 0, ESCALATE: 1, REJECT: 2 };

/** Combine rule outcomes: the most severe one wins. No outcomes means ALLOW. */
export function mostSevere(outcomes: readonly VerdictOutcome[]): VerdictOutcome {
  return outcomes.reduce<VerdictOutcome>(
    (worst, o) => (SEVERITY[o] > SEVERITY[worst] ? o : worst),
    "ALLOW",
  );
}
