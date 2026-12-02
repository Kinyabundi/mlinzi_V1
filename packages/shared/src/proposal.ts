import { z } from "zod";

/** Assets the treasury can move. Amounts are in whole units (e.g. 12.5 USDC). */
export const ASSETS = ["HBAR", "USDC"] as const;
export type Asset = (typeof ASSETS)[number];

export const PROPOSAL_ACTIONS = ["TRANSFER", "VAULT_DEPOSIT"] as const;
export type ProposalAction = (typeof PROPOSAL_ACTIONS)[number];

export const VERDICT_OUTCOMES = ["ALLOW", "ESCALATE", "REJECT"] as const;
export type VerdictOutcome = (typeof VERDICT_OUTCOMES)[number];

export const HederaAccountId = z.string().regex(/^0\.0\.\d+$/, "must be a Hedera account ID like 0.0.1234");

/**
 * A move proposed by the treasury agent. LLM output and anything received over
 * A2A is untrusted: always parse with ProposalSchema before use.
 */
export const ProposalSchema = z.object({
  action: z.enum(PROPOSAL_ACTIONS),
  amount: z.number().finite().positive(),
  asset: z.enum(ASSETS),
  /** Hedera account that receives the funds. */
  target: HederaAccountId,
  /** ENS name the agent used to find the target; verified by the guardian. */
  targetEns: z.string().trim().min(1).max(255).optional(),
  reasoning: z.string().trim().min(1).max(2000),
});

export type Proposal = z.infer<typeof ProposalSchema>;
