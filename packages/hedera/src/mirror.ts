import { z } from "zod";
import { DecisionLogEntrySchema, type DecisionLogEntry } from "@mlinzi/shared";

const HASHSCAN = "https://hashscan.io/testnet";

/** "0.0.123@1700000000.123456789" → "0.0.123-1700000000-123456789" (HashScan's form). */
export function hashscanTransactionUrl(transactionId: string): string {
  const [payer, ts] = transactionId.split("@");
  const path = ts ? `${payer}-${ts.replace(".", "-")}` : transactionId;
  return `${HASHSCAN}/transaction/${path}`;
}

export const hashscanTopicUrl = (topicId: string) => `${HASHSCAN}/topic/${topicId}`;
export const hashscanAccountUrl = (accountId: string) => `${HASHSCAN}/account/${accountId}`;

// ---------- mirror node reads (untrusted: validate everything) ----------

const AccountResponse = z.object({
  account: z.string(),
  balance: z.object({
    balance: z.number(),
    tokens: z.array(z.object({ token_id: z.string(), balance: z.number() })),
  }),
});

export interface AccountBalances {
  accountId: string;
  /** In tinybars. */
  hbarTinybars: number;
  /** Token ID → balance in the token's smallest unit. */
  tokens: Record<string, number>;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Mirror node ${res.status} for ${new URL(url).pathname}`);
  return res.json();
}

export async function getAccountBalances(mirrorUrl: string, accountId: string): Promise<AccountBalances> {
  const data = AccountResponse.parse(await getJson(`${mirrorUrl}/api/v1/accounts/${accountId}`));
  return {
    accountId: data.account,
    hbarTinybars: data.balance.balance,
    tokens: Object.fromEntries(data.balance.tokens.map((t) => [t.token_id, t.balance])),
  };
}

const TopicMessagesResponse = z.object({
  messages: z.array(
    z.object({
      consensus_timestamp: z.string(),
      sequence_number: z.number(),
      message: z.string(), // base64
    }),
  ),
});

export interface TopicLogMessage {
  sequenceNumber: number;
  consensusTimestamp: string;
  /** null when the message is not a valid Mlinzi entry (anyone with the submit key could write junk). */
  entry: DecisionLogEntry | null;
}

/** Latest messages on the decision topic, newest first, parsed as log entries. */
export async function getTopicLog(mirrorUrl: string, topicId: string, limit = 25): Promise<TopicLogMessage[]> {
  const data = TopicMessagesResponse.parse(
    await getJson(`${mirrorUrl}/api/v1/topics/${topicId}/messages?order=desc&limit=${limit}`),
  );
  return data.messages.map((m) => ({
    sequenceNumber: m.sequence_number,
    consensusTimestamp: m.consensus_timestamp,
    entry: parseLogMessage(m.message),
  }));
}

export function parseLogMessage(base64: string): DecisionLogEntry | null {
  try {
    const parsed = DecisionLogEntrySchema.safeParse(JSON.parse(Buffer.from(base64, "base64").toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
