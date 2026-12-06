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

type ViewId = "overview" | "run" | "policy" | "accounts" | "x402" | "log";

const VIEWS: { id: ViewId; label: string; title: string; note: string; icon: keyof typeof ICONS }[] = [
  {
    id: "overview",
    label: "Overview",
    title: "Treasury overview",
    note: "An AI agent runs the treasury. It can only propose. A guardian applies fixed policy — allow, escalate to a human, or reject — and every decision is written to Hedera Consensus Service.",
    icon: "home",
  },
  {
    id: "run",
    label: "Run the agent",
    title: "Run the agent",
    note: "Starts one real cycle on testnet. Every message in the conversation is read back from Hedera as it lands.",
    icon: "play",
  },
  {
    id: "policy",
    label: "Policy",
    title: "Guardian policy",
    note: "The rules every proposal is checked against. Plain code, no LLM: Claude can propose anything, but only this decides.",
    icon: "shield",
  },
  {
    id: "accounts",
    label: "Accounts",
    title: "Accounts",
    note: "Who holds which keys is the whole point: the agent alone can never empty the vault.",
    icon: "wallet",
  },
  {
    id: "x402",
    label: "Data bought",
    title: "Data bought over x402",
    note: "Before deciding, the agent pays the data agent for an HBAR/USD price via Blocky402. Auto-pay is capped at $1.",
    icon: "bolt",
  },
  {
    id: "log",
    label: "Decision log",
    title: "Decision log",
    note: "Each step is an HCS message; click its number to see it on HashScan.",
    icon: "list",
  },
];
const VIEW_IDS = VIEWS.map((v) => v.id);

/** The current view, kept in the URL hash so a link (or a reload) opens the same page. */
function useView(): [ViewId, (v: ViewId) => void] {
  const [view, setView] = useState<ViewId>("overview");
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as ViewId;
      setView(VIEW_IDS.includes(h) ? h : "overview");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const go = (v: ViewId) => {
    window.history.replaceState(null, "", `#${v}`);
    setView(v);
    window.scrollTo({ top: 0 });
  };
  return [view, go];
}

function DashboardBody({ initial, walletEnabled }: { initial: DashboardState; walletEnabled: boolean }) {
  const [running, setRunning] = useState(false);
  const { state, error } = useLiveState(initial, running);
  const [view, go] = useView();
  const names = useMemo(() => new Map(state.accounts.map((a) => [a.accountId, a.ens?.name ?? a.label])), [state.accounts]);
  const meta = VIEWS.find((v) => v.id === view) ?? VIEWS[0]!;
  const counts: Partial<Record<ViewId, number>> = {
    run: state.pending.length || undefined,
    x402: state.purchases.length,
    log: state.decisions.length,
  };

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[272px_minmax(0,1fr)]">
      <Sidebar
        view={view}
        go={go}
        counts={counts}
        pending={state.pending.length}
        topicId={state.topicId}
        updated={state.generatedAt}
        error={error}
      />
      <main className="min-w-0 px-4 pb-20 sm:px-8 xl:px-12">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line py-7">
          <div className="min-w-0 flex-1">
            <h1 className="text-[30px] font-semibold leading-tight tracking-tight text-balance">{meta.title}</h1>
            <p className="mt-2 max-w-[72ch] text-[15px] text-muted text-pretty">{meta.note}</p>
          </div>
          {walletEnabled && (
            <div className="shrink-0 text-sm">
              <WalletButton />
            </div>
          )}
        </header>

        <div className="mt-7 grid gap-8">
          {state.pending.length > 0 && (view === "overview" || view === "run") && <Pending items={state.pending} names={names} />}
          {state.pending.length > 0 && view !== "overview" && view !== "run" && (
            <button
              type="button"
              onClick={() => go("run")}
              className="flex items-center justify-between gap-3 rounded-xl border-2 border-escalate bg-escalate-soft px-5 py-3 text-left text-[15px] font-medium text-escalate"
            >
              {state.pending.length} escalated move{state.pending.length === 1 ? "" : "s"} waiting for the human approver
              <span aria-hidden="true">→</span>
            </button>
          )}

          {view === "overview" && <Overview state={state} names={names} go={go} />}
          {/* Kept mounted so a run in progress survives switching pages. */}
          <div hidden={view !== "run"}>
            <RunPanel feed={state.feed} accounts={state.accounts} onRunningChange={setRunning} />
          </div>
          {view === "policy" && <PolicyCard names={names} />}
          {view === "accounts" && <Accounts accounts={state.accounts} />}
          {view === "x402" && <Purchases items={state.purchases} totalHbar={state.stats.x402Hbar} />}
          {view === "log" && <Log decisions={state.decisions} names={names} />}
        </div>

        <footer className="mt-16 border-t border-line pt-6 text-[13px] text-muted">
          Read-only, apart from starting agent runs with a token. Everything shown comes from the public Hedera testnet mirror node — HCS
          topic{" "}
          <a className="underline" href={`${HASHSCAN}/topic/${state.topicId}`} target="_blank" rel="noreferrer">
            {state.topicId}
          </a>
          . No keys live here.
        </footer>
      </main>
    </div>
  );
}

function Sidebar({
  view,
  go,
  counts,
  pending,
  topicId,
  updated,
  error,
}: {
  view: ViewId;
  go: (v: ViewId) => void;
  counts: Partial<Record<ViewId, number>>;
  pending: number;
  topicId: string;
  updated: string;
  error: boolean;
}) {
  return (
    <aside className="z-10 bg-side text-side-ink lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:border-r lg:border-side-line">
      <div className="flex items-center gap-3 px-5 pt-5 pb-3 lg:px-6 lg:pt-7 lg:pb-6">
        <ShieldMark />
        <div>
          <div className="text-[22px] font-semibold leading-none tracking-tight">Mlinzi</div>
          <div className="mt-1 text-[12px] text-side-muted">Guardrails for an AI treasury</div>
        </div>
      </div>

      <nav aria-label="Dashboard" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible lg:px-3 lg:pb-0">
        {VIEWS.map((v) => {
          const active = v.id === view;
          const count = counts[v.id];
          const alert = v.id === "run" && pending > 0;
          return (
            <button
              key={v.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => go(v.id)}
              className={`flex min-h-11 shrink-0 items-center gap-3 rounded-lg px-3 text-[15px] font-medium transition ${
                active ? "bg-side-active text-side-ink" : "text-side-muted hover:bg-side-active/60 hover:text-side-ink"
              }`}
            >
              <Icon name={v.icon} />
              <span className="whitespace-nowrap">{v.label}</span>
              {count !== undefined && (
                <span
                  className={`ml-auto rounded-full px-2 text-[12px] tabular-nums ${
                    alert ? "bg-escalate text-white" : "bg-side-line text-side-muted"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="hidden px-6 pt-8 lg:mt-auto lg:block lg:pb-7">
        <div className="grid gap-3 rounded-xl border border-side-line p-4 text-[13px]">
          <div className="flex items-center gap-2">
            <span className={`pulse-dot h-2 w-2 rounded-full ${error ? "bg-reject" : "bg-allow"}`} />
            <span>{error ? "Reconnecting…" : `Live · ${timeOf(updated)}`}</span>
          </div>
          <div className="text-side-muted">Hedera testnet</div>
          <a className="font-mono text-side-muted hover:text-side-ink" href={`${HASHSCAN}/topic/${topicId}`} target="_blank" rel="noreferrer">
            HCS {topicId} ↗
          </a>
        </div>
      </div>
    </aside>
  );
}

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  play: "M7 4.5v15l12-7.5z",
  shield: "M12 3 20 6v6c0 5-3.4 8.3-8 10-4.6-1.7-8-5-8-10V6z",
  wallet: "M3 7a2 2 0 0 1 2-2h13v4M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2zm13 7h.01",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path d={ICONS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ShieldMark() {
  return (
    <svg width="36" height="36" viewBox="48 40 416 436" aria-hidden="true">
      <path d="M256 48 424 108V236c0 116-72 192-168 232C160 428 88 352 88 236V108z" fill="var(--color-side-brand)" />
      <path
        d="M256 86 392 134V236c0 94-56 158-136 194-80-36-136-100-136-194V134z"
        fill="none"
        stroke="var(--color-side)"
        strokeOpacity=".28"
        strokeWidth="8"
      />
      <path
        d="m178 258 54 54 104-112"
        fill="none"
        stroke="var(--color-side)"
        strokeWidth="36"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const FLOW = [
  { n: 1, title: "Propose", text: "Claude reads balances, buys a live price over x402, and proposes one move — or none." },
  { n: 2, title: "Guard", text: "The guardian, found through ENS, checks the proposal against fixed policy over A2A." },
  { n: 3, title: "Prove", text: "Proposal, verdict and execution land on HCS. Big moves wait for a human co-sign." },
];

function Overview({ state, names, go }: { state: DashboardState; names: Map<string, string>; go: (v: ViewId) => void }) {
  const recent = state.decisions.filter((d) => d.outcome).slice(0, 3);
  return (
    <>
      <Stats state={state} />
      <section className="grid gap-4 md:grid-cols-3">
        {FLOW.map((f) => (
          <div key={f.n} className="rounded-xl border border-line bg-card p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-[13px] font-semibold text-paper">{f.n}</span>
              <h2 className="text-[17px] font-semibold">{f.title}</h2>
            </div>
            <p className="mt-2 text-[14px] text-muted">{f.text}</p>
          </div>
        ))}
      </section>
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[20px] font-semibold tracking-tight">Latest decisions</h2>
          <button type="button" className="text-[14px] font-medium underline underline-offset-4" onClick={() => go("log")}>
            Full decision log →
          </button>
        </div>
        <div className="mt-4">
          <Log decisions={recent} names={names} />
        </div>
      </section>
      <button
        type="button"
        onClick={() => go("run")}
        className="flex min-h-14 items-center justify-between gap-4 rounded-xl bg-brand px-6 text-left text-[17px] font-semibold text-paper"
      >
        Run the agent on testnet
        <span aria-hidden="true">→</span>
      </button>
    </>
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
    <section className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-5">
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
    <section>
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
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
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
      {decisions.length === 0 && (
        <p className="rounded-xl border border-dashed border-line p-8 text-center text-muted">
          No decisions yet. Start one from <span className="font-medium text-ink">Run the agent</span>.
        </p>
      )}
      <ol className="grid gap-4">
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
                  ) : d.outcome === "INVALID" ? (
                    "Malformed proposal"
                  ) : (
                    <span className="text-muted">Agent activity · no move proposed</span>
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
      <p className="text-[14px] text-muted">
        {items.length} purchase{items.length === 1 ? "" : "s"} in the recent log · total{" "}
        <span className="font-semibold tabular-nums text-ink">{fmt(totalHbar, 4)} HBAR</span>
      </p>
      <ul className="mt-3 grid gap-px overflow-hidden rounded-xl border border-line bg-line">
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

function SectionTitle({ title, note }: { title: string; note: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-[22px] font-semibold tracking-tight">{title}</h2>
      <p className="text-[13px] text-muted">{note}</p>
    </div>
  );
}
