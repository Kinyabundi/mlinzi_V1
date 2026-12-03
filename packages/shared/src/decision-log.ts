import { z } from "zod";

/** Kinds of entries Mlinzi writes to its HCS topic. */
export const DECISION_LOG_KINDS = ["SYSTEM", "PROPOSAL", "VERDICT", "STATE_CHANGE", "EXECUTION"] as const;
export type DecisionLogKind = (typeof DECISION_LOG_KINDS)[number];

/**
 * One HCS message. The dashboard parses topic messages with this schema, so
 * anything read back from the mirror node is validated the same way.
 */
export const DecisionLogEntrySchema = z.object({
  v: z.literal(1),
  kind: z.enum(DECISION_LOG_KINDS),
  /** ISO timestamp from the writing service. Consensus time is authoritative. */
  at: z.iso.datetime(),
  service: z.string().min(1).max(64),
  data: z.record(z.string(), z.unknown()),
});

export type DecisionLogEntry = z.infer<typeof DecisionLogEntrySchema>;
