import type { DecisionLogEntry } from "@mlinzi/shared";

/** One HCS message as the dashboard sees it. */
export interface LogItem {
  seq: number;
  /** Consensus timestamp "seconds.nanos" — authoritative time, and HashScan's lookup key. */
  consensusTimestamp: string;
  entry: DecisionLogEntry | null;
}

export type Outcome = "ALLOW" | "ESCALATE" | "REJECT" | "INVALID";
export type StepTone = "neutral" | "ok" | "wait" | "fail";
export type ApprovalStatus = "PENDING" | "EXECUTED" | "EXPIRED" | "FAILED";

export interface Step {
  seq: number;
  at: string;
  service: string;
  label: string;
  tone: StepTone;
  link: string;
}

export interface Decision {
  key: string;
  at: string;
  proposal?: { action: string; amount: number; asset: string; target: string; reasoning: string };
  outcome?: Outcome;
  rules: { rule: string; outcome: string; reason: string }[];
  approval?: { scheduleId: string; status: ApprovalStatus; agentCosigned: boolean; requestedAt: string };
  /** The transaction that actually moved funds, if any. */
  movedTxId?: string;
  steps: Step[];
}

export const HASHSCAN = "https://hashscan.io/testnet";
export const hashscanMessage = (ts: string) => `${HASHSCAN}/transaction/${ts}`;
export const toIso = (ts: string) => new Date(Math.floor(Number(ts) * 1000)).toISOString();

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

function rulesOf(v: unknown): Decision["rules"] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((r: unknown) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    const rule = str(o.rule);
    return rule ? [{ rule, outcome: str(o.outcome) ?? "", reason: str(o.reason) ?? "" }] : [];
  });
}

/**
 * Group HCS log items into decisions (one per proposal). Items may arrive in any
 * order; output is newest first. Non-Mlinzi messages are ignored — the topic is
 * public data and anything that doesn't parse is skipped, not trusted.
 */
export function groupDecisions(items: readonly LogItem[]): Decision[] {
  const byKey = new Map<string, Decision>();
  const sorted = [...items].sort((a, b) => a.seq - b.seq);

  for (const item of sorted) {
    const e = item.entry;
    if (!e || e.kind === "SYSTEM") continue;
    const d = e.data;
    if (str(d.event)?.startsWith("x402_")) continue; // data purchases: see collectPurchases
    const proposalId = str(d.proposalId);
    const taskId = str(d.a2aTaskId);
    const key = proposalId ?? (taskId ? `task:${taskId}` : `seq:${item.seq}`);
    const at = toIso(item.consensusTimestamp);

    let decision = byKey.get(key);
    if (!decision) {
      decision = { key, at, rules: [], steps: [] };
      byKey.set(key, decision);
    }
    const step = (label: string, tone: StepTone) =>
      decision.steps.push({ seq: item.seq, at, service: e.service, label, tone, link: hashscanMessage(item.consensusTimestamp) });

    const event = str(d.event);
    switch (e.kind) {
      case "PROPOSAL": {
        decision.at = at;
        decision.proposal = {
          action: str(d.action) ?? "?",
          amount: num(d.amount) ?? 0,
          asset: str(d.asset) ?? "?",
          target: str(d.target) ?? "?",
          reasoning: str(d.reasoning) ?? "",
        };
        step("Proposal received from the treasury agent", "neutral");
        break;
      }
      case "VERDICT": {
        const outcome = str(d.outcome);
        if (outcome === "ALLOW" || outcome === "ESCALATE" || outcome === "REJECT") decision.outcome = outcome;
        decision.rules = rulesOf(d.rulesFired);
        step(
          outcome === "ALLOW"
            ? "Guardian: ALLOW — within policy"
            : outcome === "ESCALATE"
              ? "Guardian: ESCALATE — human co-sign required"
              : "Guardian: REJECT — nothing moves",
          outcome === "ALLOW" ? "ok" : outcome === "ESCALATE" ? "wait" : "fail",
        );
        break;
      }
      case "EXECUTION": {
        const tx = str(d.transactionId);
        const ok = str(d.status) === "SUCCESS";
        if (ok && tx) decision.movedTxId = tx;
        step(ok ? "Executed from the hot account" : `Execution failed: ${str(d.status) ?? "unknown"}`, ok ? "ok" : "fail");
        break;
      }
      case "STATE_CHANGE": {
        const scheduleId = str(d.scheduleId);
        if (event === "invalid_proposal") {
          decision.outcome = "INVALID";
          decision.rules = (Array.isArray(d.issues) ? d.issues : [])
            .filter((x): x is string => typeof x === "string")
            .map((reason) => ({ rule: "schema", outcome: "REJECT", reason }));
          step("Guardian: invalid proposal — rejected", "fail");
        } else if (event === "approval_requested" && scheduleId) {
          decision.approval = { scheduleId, status: "PENDING", agentCosigned: false, requestedAt: at };
          step(`Scheduled payment from the vault (${scheduleId}); needs 2 of 2 signatures`, "wait");
        } else if (event === "agent_cosigned") {
          if (decision.approval) decision.approval.agentCosigned = true;
          step("Treasury agent signed its half", "neutral");
        } else if (event === "approval_executed") {
          if (decision.approval) decision.approval.status = "EXECUTED";
          const tx = str(d.transactionId);
          if (tx) decision.movedTxId = tx;
          step("Human approver signed — transfer executed from the vault", "ok");
        } else if (event === "approval_execution_failed") {
          if (decision.approval) decision.approval.status = "FAILED";
          step(`Both signed, but the transfer failed: ${str(d.result) ?? "unknown"}`, "fail");
        } else if (event === "approval_expired") {
          if (decision.approval) decision.approval.status = "EXPIRED";
          step("Not approved in time — expired, nothing moved", "fail");
        } else {
          step(event ?? "state change", "neutral");
        }
        break;
      }
    }
  }
  return [...byKey.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export interface Stats {
  allowed: number;
  escalated: number;
  rejected: number;
  pending: number;
  /** USDC actually paid out to counterparties (executed TRANSFERs only). */
  paidOutUsdc: number;
  /** HBAR spent buying data over x402. */
  x402Hbar: number;
}

export interface Purchase {
  seq: number;
  at: string;
  ok: boolean;
  paidHbar: number | null;
  usdPerHbar: number | null;
  transactionId: string | null;
  reason: string | null;
  link: string;
}

/** x402 data purchases (and refusals) the treasury agent logged, newest first. */
export function collectPurchases(items: readonly LogItem[]): Purchase[] {
  return items
    .flatMap((item): Purchase[] => {
      const d = item.entry?.data;
      const event = str(d?.event);
      if (!d || (event !== "x402_price_purchase" && event !== "x402_payment_refused")) return [];
      const paid = num(d.paidTinybars);
      return [
        {
          seq: item.seq,
          at: toIso(item.consensusTimestamp),
          ok: event === "x402_price_purchase",
          paidHbar: paid === undefined ? null : paid / 1e8,
          usdPerHbar: num(d.usdPerHbar) ?? null,
          transactionId: str(d.transactionId) ?? null,
          reason: str(d.reason) ?? null,
          link: hashscanMessage(item.consensusTimestamp),
        },
      ];
    })
    .sort((a, b) => b.seq - a.seq);
}

export function summarize(decisions: readonly Decision[], purchases: readonly Purchase[] = []): Stats {
  const stats: Stats = { allowed: 0, escalated: 0, rejected: 0, pending: 0, paidOutUsdc: 0, x402Hbar: 0 };
  for (const p of purchases) if (p.ok && p.paidHbar) stats.x402Hbar += p.paidHbar;
  for (const d of decisions) {
    if (d.outcome === "ALLOW") stats.allowed++;
    else if (d.outcome === "ESCALATE") stats.escalated++;
    else if (d.outcome === "REJECT" || d.outcome === "INVALID") stats.rejected++;
    if (d.approval?.status === "PENDING") stats.pending++;
    if (d.movedTxId && d.proposal?.action === "TRANSFER" && d.proposal.asset === "USDC") stats.paidOutUsdc += d.proposal.amount;
  }
  return stats;
}
