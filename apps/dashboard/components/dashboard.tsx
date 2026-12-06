"use client";

import { useEffect, useMemo, useState } from "react";
import type { Decision, Outcome, Purchase, Step } from "@/lib/decisions";
import type { AccountView, DashboardState, PendingApproval } from "@/lib/state";
import { PolicyCard } from "./policy-card";
import { RunPanel } from "./run-panel";
import { useWallet, WalletButton, WalletProvider } from "./wallet";

const HASHSCAN = "https://hashscan.io/testnet";
const POLL_MS = 5_000;
/** While a run is in progress, poll faster so the conversation appears as it happens. */
const FAST_POLL_MS = 2_000;

const fmt = (n: number, max = 2) => n.toLocaleString("en-US", { maximumFractionDigits: max });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });

function useLiveState(initial: DashboardState, fast: boolean) {
  const [state, setState] = useState(initial);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const next = (await res.json()) as DashboardState;
        if (alive) {
          setState(next);
          setError(false);
        }
      } catch {
        if (alive) setError(true);
      }
    };
    const id = setInterval(tick, fast ? FAST_POLL_MS : POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fast]);
  return { state, error };
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function Dashboard({
  initial,
  walletProjectId,
  approverAccountId,
}: {
  initial: DashboardState;
  walletProjectId: string | null;
  approverAccountId: string;
}) {
  return (
    <WalletProvider projectId={walletProjectId} approverAccountId={approverAccountId}>
      <DashboardBody initial={initial} walletEnabled={walletProjectId !== null} />
    </WalletProvider>
  );
}

function DashboardBody({ initial, walletEnabled }: { initial: DashboardState; walletEnabled: boolean }) {
  const [running, setRunning] = useState(false);
  const { state, error } = useLiveState(initial, running);
  const names = useMemo(() => new Map(state.accounts.map((a) => [a.accountId, a.ens?.name ?? a.label])), [state.accounts]);

  return (
    <main className="mx-auto max-w-[1240px] px-4 pb-24 sm:px-8">
      <Header topicId={state.topicId} updated={state.generatedAt} error={error} walletEnabled={walletEnabled} />
      <Stats state={state} />
      {state.pending.length > 0 && <Pending items={state.pending} names={names} />}
      <RunPanel feed={state.feed} accounts={state.accounts} onRunningChange={setRunning} />
      <Tabs
        tabs={[
          { id: "policy", label: "Policy", render: () => <PolicyCard names={names} /> },
          { id: "accounts", label: "Accounts", render: () => <Accounts accounts={state.accounts} /> },
          {
            id: "x402",
            label: `Data bought (x402) · ${state.purchases.length}`,
            render: () => <Purchases items={state.purchases} totalHbar={state.stats.x402Hbar} />,
          },
          { id: "log", label: `Decision log · ${state.decisions.length}`, render: () => <Log decisions={state.decisions} names={names} /> },
        ]}
      />
      <footer className="mt-16 border-t border-line pt-6 text-sm text-muted">
        Read-only, apart from starting agent runs with a token. Everything shown comes from the public Hedera testnet mirror node — HCS
        topic{" "}
        <a className="underline" href={`${HASHSCAN}/topic/${state.topicId}`} target="_blank" rel="noreferrer">
          {state.topicId}
        </a>
        . No keys live here.
      </footer>
    </main>
  );
}

function Header({ topicId, updated, error, walletEnabled }: { topicId: string; updated: string; error: boolean; walletEnabled: boolean }) {
  return (
    <header className="border-b border-line py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ShieldMark />
          <h1 className="text-[40px] font-semibold leading-none tracking-tight text-balance">Mlinzi</h1>
        </div>
        {walletEnabled && (
          <div className="text-sm">
            <WalletButton />
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-[60ch] text-[17px] text-muted">
          An AI agent runs the treasury. It can only <em>propose</em>. A guardian applies fixed policy — allow, escalate to a human, or
          reject — and every decision is written to Hedera Consensus Service.
        </p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full border border-line bg-card px-3 py-1">Hedera testnet</span>
          <a
            className="rounded-full border border-line bg-card px-3 py-1 font-mono hover:border-ink"
            href={`${HASHSCAN}/topic/${topicId}`}
            target="_blank"
            rel="noreferrer"
          >
            HCS {topicId} ↗
          </a>
          <span className="flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1">
            <span className={`pulse-dot h-2 w-2 rounded-full ${error ? "bg-reject" : "bg-allow"}`} />
            {error ? "reconnecting…" : `live · ${timeOf(updated)}`}
          </span>
        </div>
      </div>
    </header>
  );
}

function ShieldMark() {
  return (
    <svg width="40" height="40" viewBox="48 40 416 436" aria-hidden="true">
      <path d="M256 48 424 108V236c0 116-72 192-168 232C160 428 88 352 88 236V108z" fill="var(--color-brand)" />
      <path
        d="M256 86 392 134V236c0 94-56 158-136 194-80-36-136-100-136-194V134z"
        fill="none"
        stroke="var(--color-paper)"
        strokeOpacity=".28"
        strokeWidth="8"
      />
      <path
        d="m178 258 54 54 104-112"
        fill="none"
        stroke="var(--color-paper)"
        strokeWidth="36"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Stats({ state }: { state: DashboardState }) {
  const s = state.stats;
  const items = [
    { label: "Allowed", value: s.allowed, tone: "text-allow" },
    { label: "Escalated to a human", value: s.escalated, tone: "text-escalate" },
    { label: "Rejected", value: s.rejected, tone: "text-reject" },
    { label: "Awaiting co-sign", value: s.pending, tone: s.pending ? "text-escalate" : "text-ink" },
    { label: "USDC paid out", value: fmt(s.paidOutUsdc), tone: "text-ink" },
  ];
  return (
    <section className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-5 mt-8">
      {items.map((i) => (
        <div key={i.label} className="bg-card px-5 py-4">
          <div className={`text-[32px] font-semibold leading-none tabular-nums ${i.tone}`}>{i.value}</div>
          <div className="mt-2 text-[13px] text-muted">{i.label}</div>
        </div>
      ))}
    </section>
  );
}

function Pending({ items, names }: { items: PendingApproval[]; names: Map<string, string> }) {
  const now = useNow();
  return (
    <section className="mt-10">
      <SectionTitle title="Waiting for a human" note="Escalated moves pay out of the 2-of-2 vault only when the approver signs." />
      <div className="mt-4 grid gap-4">
        {items.map((p) => {
          const left = Math.max(0, Date.parse(p.expiresAt) - now);
          const mins = Math.floor(left / 60000);
          const secs = Math.floor((left % 60000) / 1000);
          return (
            <article key={p.scheduleId} className="rounded-xl border-2 border-escalate bg-escalate-soft p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-escalate">ESCALATED · schedule {p.scheduleId}</div>
                  <div className="mt-1 text-[24px] font-semibold leading-tight">
                    {fmt(p.amount, 6)} {p.asset} → {names.get(p.target) ?? p.target}
                  </div>
                  <p className="mt-2 max-w-[70ch] text-[15px]">“{p.reasoning}”</p>
                  <Rules rules={p.rules} />
                </div>
                <div className="text-right">
                  <div className="font-mono text-[32px] font-semibold tabular-nums leading-none whitespace-nowrap">
                    {mins}:{String(secs).padStart(2, "0")}
                  </div>
                  <div className="text-[13px] text-muted">left to approve</div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                <Sig done={p.agentCosigned} label="Treasury agent" />
                <Sig done={false} label="Human approver" />
                <a className="underline" href={`${HASHSCAN}/schedule/${p.scheduleId}`} target="_blank" rel="noreferrer">
                  schedule on HashScan ↗
                </a>
              </div>
              <ApproveFallback scheduleId={p.scheduleId} />
            </article>
          );
        })}
      </div>
    </section>
  );
}

function Sig({ done, label }: { done: boolean; label: string }) {
  return (
    <span className={`rounded-full border px-3 py-1 ${done ? "border-allow text-allow" : "border-line bg-card text-muted"}`}>
      {done ? "✓ signed" : "○ waiting"} · {label}
    </span>
  );
}

function ApproveButton({ scheduleId }: { scheduleId: string }) {
  const w = useWallet();
  const [result, setResult] = useState<string | null>(null);
  const disabled = !w.ready || !w.accountId || !w.isApprover || w.busy || result === "SUCCESS" || result === "SUBMITTED";
  const hint = !w.ready
    ? "Wallet loading"
    : !w.accountId
      ? "Connect HashPack (top right) first"
      : !w.isApprover
        ? "Only the approver's account can co-sign"
        : undefined;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={disabled}
        title={hint}
        onClick={() => {
          w.approve(scheduleId).then(setResult, () => setResult(null));
        }}
        className="min-h-11 rounded-lg bg-ink px-5 text-[15px] font-semibold text-paper disabled:opacity-40"
      >
        {w.busy ? "Check HashPack…" : result === "SUCCESS" || result === "SUBMITTED" ? "Approved ✓" : "Approve in HashPack"}
      </button>
      <span className="text-[13px] text-muted">
        {result === "SUCCESS" || result === "SUBMITTED"
          ? "Signed. The guardian will confirm execution in a few seconds."
          : (w.error ?? hint ?? "")}
      </span>
    </div>
  );
}

function ApproveFallback({ scheduleId }: { scheduleId: string }) {
  const cmd = `pnpm schedule:sign ${scheduleId} --as approver`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-4 grid gap-3 rounded-lg border border-line bg-card p-3">
      <ApproveButton scheduleId={scheduleId} />
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <span className="text-[13px] text-muted">or from a terminal:</span>
        <code className="min-w-0 flex-1 overflow-x-auto px-2 font-mono text-[13px]">{cmd}</code>
        <button
          type="button"
          className="min-h-11 rounded-lg border border-line px-3 text-sm hover:border-ink"
          onClick={() => {
            navigator.clipboard.writeText(cmd).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

const ROLE_ACCENT: Record<AccountView["role"], string> = {
  treasury: "border-t-ink",
  vault: "border-t-brand",
  vendor: "border-t-line",
  approver: "border-t-escalate",
  guardian: "border-t-line",
};

function Accounts({ accounts }: { accounts: AccountView[] }) {
  return (
    <section>
      <SectionTitle title="Accounts" note="Who holds which keys is the whole point: the agent alone can never empty the vault." />
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {accounts.map((a) => (
          <a
            key={a.accountId}
            href={`${HASHSCAN}/account/${a.accountId}`}
            target="_blank"
            rel="noreferrer"
            className={`block rounded-xl border border-line border-t-4 bg-card p-4 hover:border-ink ${ROLE_ACCENT[a.role]}`}
          >
            <div className="text-[15px] font-semibold">{a.label}</div>
            {a.ens && (
              <div
                className="font-mono text-[13px]"
                title={a.ens.verified ? "ENSIP-28: lists this account with a signed consent" : "ENS record not verified"}
              >
                {a.ens.name} <span className={a.ens.verified ? "text-allow" : "text-reject"}>{a.ens.verified ? "✓" : "✗"}</span>
              </div>
            )}
            <div className="font-mono text-[13px] text-muted">{a.accountId} ↗</div>
            <div className="mt-3 text-[24px] font-semibold tabular-nums leading-none">
              {fmt(a.usdc)} <span className="text-[15px] font-medium text-muted">USDC</span>
            </div>
            <div className="mt-1 text-[13px] tabular-nums text-muted">{fmt(a.hbar)} HBAR</div>
            <div className="mt-3 text-[13px] text-muted">{a.keys}</div>
          </a>
        ))}
      </div>
    </section>
  );
}

const STAMP: Record<Outcome, { label: string; cls: string }> = {
  ALLOW: { label: "ALLOW", cls: "border-allow text-allow bg-allow-soft" },
  ESCALATE: { label: "ESCALATE", cls: "border-escalate text-escalate bg-escalate-soft" },
  REJECT: { label: "REJECT", cls: "border-reject text-reject bg-reject-soft" },
  INVALID: { label: "INVALID", cls: "border-reject text-reject bg-reject-soft" },
};

const TONE_DOT: Record<Step["tone"], string> = {
  neutral: "bg-muted",
  ok: "bg-allow",
  wait: "bg-escalate",
  fail: "bg-reject",
};

function Log({ decisions, names }: { decisions: Decision[]; names: Map<string, string> }) {
  return (
    <section>
      <SectionTitle title="Decision log" note="Each step is an HCS message; click its number to see it on HashScan." />
      {decisions.length === 0 && (
        <p className="mt-4 rounded-xl border border-dashed border-line p-8 text-center text-muted">
          No decisions yet. Trigger the treasury agent with <code className="font-mono">POST /run</code>.
        </p>
      )}
      <ol className="mt-4 grid gap-4">
        {decisions.map((d) => (
          <li key={d.key} className="rounded-xl border border-line bg-card p-5">
            <div className="flex flex-wrap items-start gap-4">
              {d.outcome && (
                <span
                  className={`-rotate-2 rounded-md border-2 px-3 py-1 font-mono text-[13px] font-bold tracking-wide ${STAMP[d.outcome].cls}`}
                >
                  {STAMP[d.outcome].label}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[18px] font-semibold leading-snug">
                  {d.proposal ? (
                    <>
                      {d.proposal.action === "VAULT_DEPOSIT" ? "Deposit" : "Pay"} {fmt(d.proposal.amount, 6)} {d.proposal.asset} →{" "}
                      {names.get(d.proposal.target) ?? <span className="font-mono">{d.proposal.target}</span>}
                    </>
                  ) : (
                    "Malformed proposal"
                  )}
                </div>
                <div className="text-[13px] text-muted">
                  {dayOf(d.at)} {timeOf(d.at)}
                  {d.movedTxId && (
                    <>
                      {" · "}
                      <a className="underline" href={`${HASHSCAN}/transaction/${d.movedTxId}`} target="_blank" rel="noreferrer">
                        funds moved ↗
                      </a>
                    </>
                  )}
                </div>
                {d.proposal?.reasoning && <p className="mt-3 max-w-[75ch] text-[15px]">“{d.proposal.reasoning}”</p>}
                <Rules rules={d.rules} />
              </div>
            </div>
            <ol className="mt-4 grid gap-1 border-t border-line pt-3">
              {d.steps.map((s) => (
                <li key={s.seq} className="flex items-baseline gap-3 text-[14px]">
                  <span className={`h-2 w-2 shrink-0 translate-y-[-1px] rounded-full ${TONE_DOT[s.tone]}`} />
                  <a
                    className="w-12 shrink-0 font-mono text-muted underline-offset-2 hover:underline"
                    href={s.link}
                    target="_blank"
                    rel="noreferrer"
                  >
                    #{s.seq}
                  </a>
                  <span className="min-w-0 flex-1">{s.label}</span>
                  <span className="hidden shrink-0 text-[13px] text-muted sm:inline">
                    {s.service} · {timeOf(s.at)}
                  </span>
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Purchases({ items, totalHbar }: { items: Purchase[]; totalHbar: number }) {
  if (items.length === 0) return <p className="text-muted">No x402 purchases in the recent log yet.</p>;
  return (
    <section>
      <SectionTitle
        title="Data bought over x402"
        note={`Before deciding, the agent pays the data agent for an HBAR/USD price via Blocky402 — auto-pay capped at $1. Total: ${fmt(totalHbar, 4)} HBAR.`}
      />
      <ul className="mt-4 grid gap-px overflow-hidden rounded-xl border border-line bg-line">
        {items.map((p) => (
          <li key={p.seq} className="flex flex-wrap items-baseline gap-3 bg-card px-4 py-3 text-[14px]">
            <a className="w-12 shrink-0 font-mono text-muted hover:underline" href={p.link} target="_blank" rel="noreferrer">
              #{p.seq}
            </a>
            <span className={p.ok ? "text-allow" : "text-reject"}>{p.ok ? "paid" : "refused"}</span>
            <span className="min-w-0 flex-1">
              {p.ok
                ? `${p.paidHbar !== null ? `${fmt(p.paidHbar, 4)} HBAR` : "paid"} for HBAR/USD ${p.usdPerHbar?.toFixed(5) ?? "?"}`
                : (p.reason ?? "refused")}
            </span>
            {p.transactionId && (
              <a
                className="font-mono text-[13px] text-muted underline"
                href={`${HASHSCAN}/transaction/${p.transactionId}`}
                target="_blank"
                rel="noreferrer"
              >
                settlement ↗
              </a>
            )}
            <span className="text-[13px] text-muted">{timeOf(p.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Rules({ rules }: { rules: Decision["rules"] }) {
  if (rules.length === 0) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {rules.map((r) => (
        <li key={r.rule + r.reason} className="rounded-md border border-line bg-paper px-2 py-1 text-[13px]">
          <span className="font-mono font-medium">{r.rule}</span> <span className="text-muted">— {r.reason}</span>
        </li>
      ))}
    </ul>
  );
}

function Tabs({ tabs }: { tabs: { id: string; label: string; render: () => React.ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0]?.id);
  const current = tabs.find((t) => t.id === active) ?? tabs[0];
  return (
    <section className="mt-10">
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === current?.id}
            onClick={() => setActive(t.id)}
            className={`-mb-px border-b-2 px-4 py-2 text-[15px] font-medium transition ${
              t.id === current?.id ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-6">
        {current?.render()}
      </div>
    </section>
  );
}

function SectionTitle({ title, note }: { title: string; note: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-[22px] font-semibold tracking-tight">{title}</h2>
      <p className="text-[13px] text-muted">{note}</p>
    </div>
  );
}
