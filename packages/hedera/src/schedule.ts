import { ScheduleCreateTransaction, type Client } from "@hashgraph/sdk";
import { buildMoveTransaction, type MoveParams } from "./moves";

export interface ScheduledMove {
  scheduleId: string;
  /** The ScheduleCreate transaction ID. */
  transactionId: string;
}

/**
 * Wrap a move in a ScheduleCreate. The client's operator (the guardian) pays
 * and is the admin, but holds none of the keys the transfer needs: it executes
 * only once the source account's key (the vault's 2-of-2) is satisfied by
 * ScheduleSign transactions.
 */
export async function createScheduledMove(client: Client, move: MoveParams, memo: string): Promise<ScheduledMove> {
  const adminKey = client.operatorPublicKey;
  const payer = client.operatorAccountId;
  if (!adminKey || !payer) throw new Error("Client has no operator");

  const response = await new ScheduleCreateTransaction()
    .setScheduledTransaction(buildMoveTransaction(move))
    .setPayerAccountId(payer)
    .setAdminKey(adminKey)
    .setScheduleMemo(memo.slice(0, 100))
    .execute(client);
  const receipt = await response.getReceipt(client);
  if (!receipt.scheduleId) throw new Error("No schedule ID in receipt");
  return { scheduleId: receipt.scheduleId.toString(), transactionId: response.transactionId.toString() };
}
