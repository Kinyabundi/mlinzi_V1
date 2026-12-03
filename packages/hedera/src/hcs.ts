import { TopicId, TopicMessageSubmitTransaction, type Client } from "@hashgraph/sdk";
import { DecisionLogEntrySchema, type DecisionLogEntry, type DecisionLogKind } from "@mlinzi/shared";

export interface LoggedDecision {
  topicId: string;
  sequenceNumber: number;
  transactionId: string;
}

/** Build a validated log entry. `at` defaults to now. */
export function buildLogEntry(
  kind: DecisionLogKind,
  service: string,
  data: Record<string, unknown>,
  at: Date = new Date(),
): DecisionLogEntry {
  return DecisionLogEntrySchema.parse({ v: 1, kind, at: at.toISOString(), service, data });
}

/** JSON for an entry. bigint values (e.g. sequence numbers) become strings. */
export function encodeLogEntry(entry: DecisionLogEntry): string {
  return JSON.stringify(DecisionLogEntrySchema.parse(entry), (_k, v: unknown) =>
    typeof v === "bigint" ? v.toString() : v,
  );
}

/**
 * Write one decision to the HCS topic and wait for consensus. The client's
 * operator must satisfy the topic's submit key. Returns the sequence number.
 * Every proposal, verdict and state change goes through here — no silent paths.
 */
export async function logDecision(client: Client, topicId: string, entry: DecisionLogEntry): Promise<LoggedDecision> {
  const response = await new TopicMessageSubmitTransaction()
    .setTopicId(TopicId.fromString(topicId))
    .setMessage(encodeLogEntry(entry))
    .execute(client);
  const receipt = await response.getReceipt(client);
  if (receipt.topicSequenceNumber == null) {
    throw new Error("HCS receipt has no sequence number");
  }
  return {
    topicId,
    sequenceNumber: receipt.topicSequenceNumber.toNumber(),
    transactionId: response.transactionId.toString(),
  };
}
