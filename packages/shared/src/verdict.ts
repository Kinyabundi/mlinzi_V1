import { z } from "zod";
import { VERDICT_OUTCOMES } from "./proposal";

/** The guardian's `verdict` artifact — the contract between guardian and its A2A clients. */
export const GuardianVerdictSchema = z.object({
  outcome: z.enum(VERDICT_OUTCOMES),
  proposalId: z.string(),
  rulesFired: z.array(z.object({ rule: z.string(), outcome: z.enum(VERDICT_OUTCOMES), reason: z.string() })),
  hcs: z.object({
    topicId: z.string(),
    proposalSequenceNumber: z.number(),
    verdictSequenceNumber: z.number(),
    verdictTransactionId: z.string(),
    topicUrl: z.string(),
    verdictTransactionUrl: z.string(),
  }),
  /** Present on ESCALATE: the scheduled move out of the 2-of-2 vault. */
  approval: z
    .object({
      scheduleId: z.string(),
      scheduleUrl: z.string(),
      scheduleTxId: z.string(),
      from: z.string(),
      signersNeeded: z.array(z.string()),
      expiresInMinutes: z.number(),
      hcsSequenceNumber: z.number(),
    })
    .optional(),
});

export type GuardianVerdict = z.infer<typeof GuardianVerdictSchema>;
