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

// ---------- tokens ----------

const TokenResponse = z.object({ decimals: z.coerce.number().int().nonnegative() });

const decimalsCache = new Map<string, number>();

/** Token decimals from the mirror node (cached — they never change). */
export async function getTokenDecimals(mirrorUrl: string, tokenId: string): Promise<number> {
  const cached = decimalsCache.get(tokenId);
  if (cached !== undefined) return cached;
  const { decimals } = TokenResponse.parse(await getJson(`${mirrorUrl}/api/v1/tokens/${tokenId}`));
  decimalsCache.set(tokenId, decimals);
  return decimals;
}

// ---------- scheduled transactions ----------

/** Network default lifetime of a schedule when no expiration is set. */
export const DEFAULT_SCHEDULE_LIFETIME_SECONDS = 30 * 60;

const ScheduleResponse = z.object({
  schedule_id: z.string(),
  consensus_timestamp: z.string(),
  executed_timestamp: z.string().nullable(),
  expiration_time: z.string().nullable().optional(),
  deleted: z.boolean(),
  signatures: z.array(z.object({ public_key_prefix: z.string(), consensus_timestamp: z.string() })),
});
export type ScheduleInfo = z.infer<typeof ScheduleResponse>;

export type ScheduleStatus = "PENDING" | "EXECUTED" | "DELETED" | "EXPIRED";

export async function getSchedule(mirrorUrl: string, scheduleId: string): Promise<ScheduleInfo | null> {
  const res = await fetch(`${mirrorUrl}/api/v1/schedules/${scheduleId}`, { headers: { accept: "application/json" } });
  if (res.status === 404) return null; // not ingested by the mirror node yet
  if (!res.ok) throw new Error(`Mirror node ${res.status} for schedule ${scheduleId}`);
  return ScheduleResponse.parse(await res.json());
}

/** "1700000000.123456789" → milliseconds. */
export const timestampToMs = (ts: string) => Math.floor(Number(ts) * 1000);

export function scheduleStatus(info: ScheduleInfo, now: Date): ScheduleStatus {
  if (info.executed_timestamp) return "EXECUTED";
  if (info.deleted) return "DELETED";
  const expiresAt = info.expiration_time
    ? timestampToMs(info.expiration_time)
    : timestampToMs(info.consensus_timestamp) + DEFAULT_SCHEDULE_LIFETIME_SECONDS * 1000;
  return now.getTime() > expiresAt ? "EXPIRED" : "PENDING";
}

const ScheduledTxResponse = z.object({
  transactions: z.array(z.object({ result: z.string(), transaction_id: z.string(), scheduled: z.boolean() })),
});

/**
 * Result of the inner transaction a schedule executed (e.g. "SUCCESS" or
 * "INSUFFICIENT_TOKEN_BALANCE"), looked up by the ScheduleCreate transaction ID.
 */
export async function getScheduledTransactionResult(
  mirrorUrl: string,
  scheduleCreateTxId: string,
): Promise<{ result: string; transactionId: string } | null> {
  const [payer, ts] = scheduleCreateTxId.split("@");
  if (!ts) return null;
  const id = `${payer}-${ts.replace(".", "-")}`;
  const data = ScheduledTxResponse.parse(await getJson(`${mirrorUrl}/api/v1/transactions/${id}?scheduled=true`));
  const tx = data.transactions.find((t) => t.scheduled);
  return tx ? { result: tx.result, transactionId: tx.transaction_id } : null;
}

export const hashscanScheduleUrl = (scheduleId: string) => `${HASHSCAN}/schedule/${scheduleId}`;

// ---------- network exchange rate ----------

const ExchangeRateResponse = z.object({
  current_rate: z.object({
    cent_equivalent: z.number().positive(),
    hbar_equivalent: z.number().positive(),
    expiration_time: z.number(),
  }),
  timestamp: z.string(),
});

export interface HbarUsdRate {
  usdPerHbar: number;
  /** Unix seconds when the network's current rate expires. */
  expiresAt: number;
  timestamp: string;
}

/** HBAR/USD from the Hedera network's own exchange-rate file (via the mirror node). */
export async function getHbarUsdRate(mirrorUrl: string): Promise<HbarUsdRate> {
  const data = ExchangeRateResponse.parse(await getJson(`${mirrorUrl}/api/v1/network/exchangerate`));
  const { cent_equivalent, hbar_equivalent, expiration_time } = data.current_rate;
  return { usdPerHbar: cent_equivalent / hbar_equivalent / 100, expiresAt: expiration_time, timestamp: data.timestamp };
}

/** Largest tinybar amount worth at most `usd` at the given rate. */
export const usdToTinybars = (usd: number, usdPerHbar: number) => Math.floor((usd / usdPerHbar) * 1e8);

// ---------- transfers ----------

const TransactionTransfersResponse = z.object({
  transactions: z.array(
    z.object({
      result: z.string(),
      transfers: z.array(z.object({ account: z.string(), amount: z.number() })),
    }),
  ),
});

/** "0.0.1@1700000000.123" → "0.0.1-1700000000-123" (mirror-node path form). */
export const mirrorTxId = (txId: string) => txId.replace(/@(\d+)\.(\d+)$/, "-$1-$2");

/**
 * Tinybars an account received in a transaction, read from the mirror node —
 * proof of what was actually paid. Retries while the mirror node catches up.
 */
export async function getHbarReceived(
  mirrorUrl: string,
  transactionId: string,
  accountId: string,
  attempts = 5,
): Promise<number | null> {
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(`${mirrorUrl}/api/v1/transactions/${mirrorTxId(transactionId)}`);
    if (res.ok) {
      const tx = TransactionTransfersResponse.parse(await res.json()).transactions[0];
      if (tx?.result === "SUCCESS") return tx.transfers.filter((t) => t.account === accountId).reduce((sum, t) => sum + t.amount, 0);
      if (tx) return null;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

const AccountEvmResponse = z.object({ evm_address: z.string().nullable() });

/** The EVM address the network associates with a Hedera account (its ECDSA alias, or long-zero form). */
export async function getAccountEvmAddress(mirrorUrl: string, accountId: string): Promise<string | null> {
  const data = AccountEvmResponse.parse(await getJson(`${mirrorUrl}/api/v1/accounts/${accountId}`));
  return data.evm_address ? data.evm_address.toLowerCase() : null;
}
