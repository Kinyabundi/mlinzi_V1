import {
  DEFAULT_SCHEDULE_LIFETIME_SECONDS,
  getAccountBalances,
  getSchedule,
  getTokenDecimals,
  getTopicLog,
  scheduleStatus,
  timestampToMs,
} from "@mlinzi/hedera/mirror";
import { createPublicClient, http, type Hex, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { verifyAgentAccount } from "@mlinzi/ens";
import { toFeed, type FeedMessage } from "./feed";
import { getAccountEvmAddress } from "@mlinzi/hedera/mirror";
import type { DashboardConfig } from "./config";
import { collectPurchases, groupDecisions, summarize, type Decision, type Purchase, type Stats } from "./decisions";

export interface AccountView {
  role: "treasury" | "vault" | "vendor" | "approver" | "guardian";
  label: string;
  accountId: string;
  keys: string;
  hbar: number;
  usdc: number;
  /** ENS name and whether it verifies (ENSIP-28 account + signed consent). */
  ens?: { name: string; verified: boolean };
}

export interface PendingApproval {
  proposalKey: string;
  scheduleId: string;
  amount: number;
  asset: string;
  target: string;
  reasoning: string;
  rules: Decision["rules"];
  from: string;
  agentCosigned: boolean;
  signatures: number;
  expiresAt: string;
}

export interface DashboardState {
  generatedAt: string;
  network: "testnet";
  topicId: string;
  accounts: AccountView[];
  stats: Stats;
  pending: PendingApproval[];
  decisions: Decision[];
  purchases: Purchase[];
  /** Recent HCS entries as agent-to-agent messages, oldest first. */
  feed: FeedMessage[];
}

const LOG_LIMIT = 100;
const ENS_TTL_MS = 5 * 60_000;
let ensCache: { at: number; names: Map<string, { name: string; verified: boolean }> } | undefined;

/** ENS names of the fleet (<role>.<team>), verified the same way the guardian does. Cached; ENS changes rarely. */
async function fleetEns(config: DashboardConfig): Promise<Map<string, { name: string; verified: boolean }>> {
  if (!config.ENS_TEAM_NAME || !config.SEPOLIA_RPC_URL) return new Map();
  if (ensCache && Date.now() - ensCache.at < ENS_TTL_MS) return ensCache.names;
  const client = createPublicClient({ chain: sepolia, transport: http(config.SEPOLIA_RPC_URL) }) as PublicClient;
  const fleet = [
    ["treasury", config.TREASURY_HOT_ACCOUNT_ID],
    ["guardian", config.GUARDIAN_ACCOUNT_ID],
    ["data", config.DATA_AGENT_ACCOUNT_ID],
  ] as const;
  const names = new Map<string, { name: string; verified: boolean }>();
  await Promise.all(
    fleet.map(async ([label, accountId]) => {
      const name = `${label}.${config.ENS_TEAM_NAME}`;
      const evm = await getAccountEvmAddress(config.HEDERA_MIRROR_NODE_URL, accountId).catch(() => null);
      const check = evm ? await verifyAgentAccount(client, name, evm as Hex).catch(() => null) : null;
      names.set(accountId, { name, verified: !!check?.ok });
    }),
  );
  ensCache = { at: Date.now(), names };
  return names;
}

export async function buildState(config: DashboardConfig, now: Date = new Date()): Promise<DashboardState> {
  const mirror = config.HEDERA_MIRROR_NODE_URL;
  const [log, decimals] = await Promise.all([
    getTopicLog(mirror, config.HCS_TOPIC_ID, LOG_LIMIT),
    getTokenDecimals(mirror, config.USDC_TOKEN_ID),
  ]);
  const items = log.map((m) => ({ seq: m.sequenceNumber, consensusTimestamp: m.consensusTimestamp, entry: m.entry }));
  const decisions = groupDecisions(items);
  const purchases = collectPurchases(items);
  const feed = toFeed(items);

  const accountSpecs: Omit<AccountView, "hbar" | "usdc">[] = [
    { role: "treasury", label: "Treasury hot account", accountId: config.TREASURY_HOT_ACCOUNT_ID, keys: "agent key — small balance, everyday spending" },
    { role: "vault", label: "Vault", accountId: config.VAULT_ACCOUNT_ID, keys: "2-of-2: agent + human approver" },
    { role: "vendor", label: "Data agent (vendor)", accountId: config.DATA_AGENT_ACCOUNT_ID, keys: "allowlisted counterparty" },
    { role: "approver", label: "Human approver", accountId: config.APPROVER_ACCOUNT_ID, keys: "HashPack wallet — co-signs escalations" },
    { role: "guardian", label: "Guardian", accountId: config.GUARDIAN_ACCOUNT_ID, keys: "writes the HCS log; holds no treasury key" },
  ];
  const ens = await fleetEns(config).catch(() => new Map<string, { name: string; verified: boolean }>());
  const accounts = await Promise.all(
    accountSpecs.map(async (spec) => {
      const b = await getAccountBalances(mirror, spec.accountId);
      const name = ens.get(spec.accountId);
      return {
        ...spec,
        hbar: b.hbarTinybars / 1e8,
        usdc: (b.tokens[config.USDC_TOKEN_ID] ?? 0) / 10 ** decimals,
        ...(name ? { ens: name } : {}),
      };
    }),
  );

  // Confirm each pending approval against the schedule itself (the log can lag the poller).
  const pending: PendingApproval[] = [];
  for (const d of decisions) {
    if (d.approval?.status !== "PENDING" || !d.proposal) continue;
    const info = await getSchedule(mirror, d.approval.scheduleId);
    if (info && scheduleStatus(info, now) !== "PENDING") continue;
    const created = info ? timestampToMs(info.consensus_timestamp) : Date.parse(d.approval.requestedAt);
    const expires = info?.expiration_time ? timestampToMs(info.expiration_time) : created + DEFAULT_SCHEDULE_LIFETIME_SECONDS * 1000;
    pending.push({
      proposalKey: d.key,
      scheduleId: d.approval.scheduleId,
      amount: d.proposal.amount,
      asset: d.proposal.asset,
      target: d.proposal.target,
      reasoning: d.proposal.reasoning,
      rules: d.rules,
      from: config.VAULT_ACCOUNT_ID,
      agentCosigned: d.approval.agentCosigned,
      signatures: info?.signatures.length ?? 0,
      expiresAt: new Date(expires).toISOString(),
    });
  }

  return {
    generatedAt: now.toISOString(),
    network: "testnet",
    topicId: config.HCS_TOPIC_ID,
    accounts,
    stats: { ...summarize(decisions, purchases), pending: pending.length },
    pending,
    decisions,
    purchases: purchases.slice(0, 8),
    feed,
  };
}
