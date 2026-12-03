import { AccountId, Hbar, HbarUnit, TokenId, TransferTransaction } from "@hashgraph/sdk";
import type { Proposal } from "@mlinzi/shared";

/**
 * Convert a whole-unit amount (e.g. 12.5) to the token's smallest unit as a
 * bigint, exactly. Refuses amounts with more decimals than the token supports.
 */
export function toSmallestUnit(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("amount must be a positive number");
  const [whole = "0", frac = ""] = amount.toFixed(Math.min(decimals + 2, 20)).split(".");
  const trimmed = frac.replace(/0+$/, "");
  if (trimmed.length > decimals) throw new Error(`amount has more than ${decimals} decimal places`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(trimmed.padEnd(decimals, "0") || "0");
}

export interface MoveParams {
  proposal: Pick<Proposal, "amount" | "asset" | "target">;
  /** Account the funds leave from (hot account for ALLOW, vault for ESCALATE). */
  from: string;
  usdcTokenId: string;
  usdcDecimals: number;
}

/** Unsigned, unfrozen transfer for a proposal — executed directly or wrapped in a schedule. */
export function buildMoveTransaction({ proposal, from, usdcTokenId, usdcDecimals }: MoveParams): TransferTransaction {
  const tx = new TransferTransaction();
  const fromId = AccountId.fromString(from);
  const toId = AccountId.fromString(proposal.target);
  if (proposal.asset === "HBAR") {
    const tinybars = toSmallestUnit(proposal.amount, 8);
    tx.addHbarTransfer(fromId, Hbar.fromTinybars(-tinybars)).addHbarTransfer(toId, Hbar.fromTinybars(tinybars));
  } else {
    const units = toSmallestUnit(proposal.amount, usdcDecimals);
    const token = TokenId.fromString(usdcTokenId);
    tx.addTokenTransfer(token, fromId, -units).addTokenTransfer(token, toId, units);
  }
  return tx;
}

export const hbar = (amount: number) => Hbar.from(amount, HbarUnit.Hbar);
