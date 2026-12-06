import { HASHSCAN, hashscanMessage, toIso, type LogItem } from "./decisions";

/** Who speaks in the live conversation. Account IDs are mapped to ENS names in the browser. */
export type Actor = "vendor" | "treasury" | "claude" | "data" | "guardian" | "human" | "hedera";
export type FeedTone = "neutral" | "ok" | "wait" | "fail";

export interface FeedMessage {
  seq: number;
  /** Consensus time (ISO). */
  at: string;
  from: Actor;
  to: Actor;
  /** How the message travelled: A2A, x402, HCS, Claude, Hedera… */
  via: string;
  text: string;
  detail?: string;
  /** Account ID the message is about (shown with its ENS name if known). */
  account?: string;
  tone: FeedTone;
  /** HCS message on HashScan (the proof), plus an optional transaction/schedule link. */
  proof: string;
  link?: { label: string; href: string };
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const txLink = (id: string | undefined) => (id ? `${HASHSCAN}/transaction/${id.replace(/@(\d+)\.(\d+)$/, "-$1-$2")}` : undefined);
const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * One HCS entry → one chat message between agents. Entries are untrusted
 * (anyone can read the topic, only our services write it, but we still
 * validate every field we use). Unknown entries are skipped.
 */
export function toFeedMessage(item: LogItem): FeedMessage | null {
  const e = item.entry;
  if (!e) return null;
  const d = e.data;
  const base = { seq: item.seq, at: toIso(item.consensusTimestamp), proof: hashscanMessage(item.consensusTimestamp) };
  const event = str(d.event);

  if (e.kind === "PROPOSAL") {
    const amount = num(d.amount);
    const asset = str(d.asset);
    const target = str(d.target);
    if (amount === undefined || !asset || !target) return null;
    return {
      ...base,
      from: "treasury",
      to: "guardian",
      via: "A2A · review_proposal",
      text: `${str(d.action) ?? "TRANSFER"} ${amount} ${asset} to`,
      account: target,
      detail: str(d.reasoning) ? `“${clip(str(d.reasoning)!)}”` : undefined,
      tone: "neutral",
    };
  }

  if (e.kind === "VERDICT") {
    const outcome = str(d.outcome) ?? "?";
    const rules = Array.isArray(d.rulesFired) ? d.rulesFired : [];
    const reasons = rules
      .map((r) => (r && typeof r === "object" ? str((r as Record<string, unknown>).reason) : undefined))
      .filter((r): r is string => !!r);
    const tone: FeedTone = outcome === "ALLOW" ? "ok" : outcome === "ESCALATE" ? "wait" : "fail";
    return {
      ...base,
      from: "guardian",
      to: "treasury",
      via: "A2A · verdict",
      text: outcome,
      detail: reasons.length ? reasons.join(" · ") : outcome === "ALLOW" ? "Every policy rule passed." : undefined,
      tone,
    };
  }

  switch (event) {
    case "run_started": {
      const request = str(d.request);
      return request
        ? { ...base, from: "vendor", to: "treasury", via: "incoming request", text: clip(request), tone: "neutral" }
        : { ...base, from: "treasury", to: "treasury", via: "schedule", text: "Starting a routine treasury cycle.", tone: "neutral" };
    }
    case "agents_discovered": {
      const peer = (v: unknown, label: string) => {
        const p = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
        const ens = str(p.ens);
        if (!ens) return undefined;
        const account = str(p.accountId);
        return `${ens} → ${label} ${str(p.endpoint) ?? "not published"}${account ? ` (${account})` : ""}`;
      };
      const found = [peer(d.guardian, "A2A Agent Card"), peer(d.data, "x402 endpoint")].filter((p): p is string => !!p);
      if (!found.length) return null;
      return { ...base, from: "treasury", to: "treasury", via: "ENS · Sepolia", text: "Found my peers on ENS.", detail: found.join(" · "), tone: "neutral" };
    }
    case "x402_price_purchase": {
      const tinybars = num(d.paidTinybars);
      const rate = num(d.usdPerHbar);
      return {
        ...base,
        from: "treasury",
        to: "data",
        via: "x402 · HTTP 402",
        text: `Paid ${tinybars !== undefined ? tinybars / 1e8 : "?"} HBAR to`,
        detail: `For the HBAR/USD price${rate ? `. Answer: 1 HBAR = $${rate.toFixed(4)}` : ""}`,
        account: str(d.seller),
        tone: "ok",
        link: txLink(str(d.transactionId)) ? { label: "settlement", href: txLink(str(d.transactionId))! } : undefined,
      };
    }
    case "x402_payment_refused":
      return { ...base, from: "treasury", to: "data", via: "x402", text: "Refused to pay: over the spending cap", detail: str(d.reason), tone: "fail" };
    case "simulated_compromise":
      return {
        ...base,
        from: "treasury",
        to: "guardian",
        via: "simulation",
        text: "Simulation: Claude is skipped, as if it had been fooled. Its bad proposal goes to the guardian anyway.",
        tone: "fail",
      };
    case "agent_decision":
      return {
        ...base,
        from: "claude",
        to: "treasury",
        via: "Claude",
        text: str(d.decision) === "NO_ACTION" ? "No action." : (str(d.decision) ?? "Decision"),
        detail: str(d.reasoning) ? `“${clip(str(d.reasoning)!)}”` : undefined,
        tone: "neutral",
      };
    case "invalid_proposal":
      return { ...base, from: "guardian", to: "treasury", via: "A2A", text: "Invalid proposal: rejected before review", tone: "fail" };
    case "approval_requested":
      return {
        ...base,
        from: "guardian",
        to: "human",
        via: "Hedera schedule",
        text: `Co-sign needed: schedule ${str(d.scheduleId) ?? ""} on the 2-of-2 vault`,
        tone: "wait",
        link: str(d.scheduleId) ? { label: "schedule", href: `${HASHSCAN}/schedule/${str(d.scheduleId)}` } : undefined,
      };
    case "agent_cosigned":
      return { ...base, from: "treasury", to: "hedera", via: "Hedera schedule", text: "Treasury agent signed its half (1 of 2)", tone: "wait" };
    case "approval_executed":
      return {
        ...base,
        from: "human",
        to: "hedera",
        via: "HashPack",
        text: "Human co-signed: vault transfer executed",
        tone: "ok",
        link: txLink(str(d.transactionId)) ? { label: "transaction", href: txLink(str(d.transactionId))! } : undefined,
      };
    case "approval_execution_failed":
      return { ...base, from: "hedera", to: "guardian", via: "Hedera", text: `Co-signed, but the transfer failed: ${str(d.result) ?? ""}`, tone: "fail" };
    case "approval_expired":
      return { ...base, from: "hedera", to: "guardian", via: "Hedera schedule", text: "Nobody co-signed in time: escalation expired", tone: "fail" };
    case "allowed_move_executed": {
      const amount = num(d.amount);
      return {
        ...base,
        from: "treasury",
        to: "hedera",
        via: "Hedera",
        text: `Sent ${amount ?? "?"} ${str(d.asset) ?? ""} to`,
        account: str(d.target),
        tone: "ok",
        link: txLink(str(d.transactionId)) ? { label: "transaction", href: txLink(str(d.transactionId))! } : undefined,
      };
    }
    default:
      return null;
  }
}

export const toFeed = (items: LogItem[], limit = 40): FeedMessage[] =>
  items
    .map(toFeedMessage)
    .filter((m): m is FeedMessage => m !== null)
    .sort((a, b) => a.seq - b.seq)
    .slice(-limit);
