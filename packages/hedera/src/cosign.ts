import { ScheduleId, ScheduleSignTransaction, type Client } from "@hashgraph/sdk";

/** Add the client operator's signature to a scheduled transaction. Returns the receipt status. */
export async function signSchedule(client: Client, scheduleId: string): Promise<{ status: string; transactionId: string }> {
  const response = await new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(scheduleId)).execute(client);
  const receipt = await response.getReceipt(client);
  return { status: receipt.status.toString(), transactionId: response.transactionId.toString() };
}
