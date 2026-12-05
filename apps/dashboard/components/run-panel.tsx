"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { SCENARIO_IDS, SCENARIOS, type ScenarioId } from "@/lib/scenarios";

const TOKEN_KEY = "mlinzi.runToken";

/** The agent's run report, read defensively: only what this panel shows. */
const ReportSchema = z.object({
  price: z
    .object({ ok: z.boolean(), paidTinybars: z.number().nullable().optional(), transaction: z.string().nullable().optional(), reason: z.string().optional() })
    .optional(),
  agent: z.object({
    decision: z.string(),
    reasoning: z.string(),
    proposal: z.object({ action: z.string(), amount: z.number(), asset: z.string(), target: z.string(), targetEns: z.string().optional() }).optional(),
  }),
  guardian: z
    .object({
      state: z.string(),
      message: z.string().optional(),
      verdict: z
        .object({
          outcome: z.string(),
          rulesFired: z.array(z.object({ rule: z.string(), outcome: z.string(), reason: z.string() })),
          hcs: z.object({ verdictTransactionUrl: z.string() }),
          approval: z.object({ scheduleId: z.string(), scheduleUrl: z.string() }).optional(),
        })
        .optional(),
    })
    .optional(),
  execution: z
    .object({ kind: z.string(), transactionUrl: z.string().optional(), reason: z.string().optional(), scheduleId: z.string().optional() })
    .optional(),
  next: z.string().optional(),
});
type Report = z.infer<typeof ReportSchema>;

const OUTCOME_TONE: Record<string, string> = {
  ALLOW: "border-allow bg-allow-soft text-allow",
  ESCALATE: "border-escalate bg-escalate-soft text-escalate",
  REJECT: "border-reject bg-reject-soft text-reject",
};

/** "0.0.1@1700000000.123" → HashScan URL. (Inlined: shared packages pull in Node-only config code.) */
const hashscanTransactionUrl = (txId: string) =>
  `https://hashscan.io/testnet/transaction/${txId.replace(/@(\d+)\.(\d+)$/, "-$1-$2")}`;

/** Only links to HashScan are rendered; report contents are untrusted. */
const safeLink = (u: string | null | undefined) => (u && u.startsWith("https://hashscan.io/") ? u : null);

export function RunPanel() {
  const [token, setToken] = useState("");
  const [running, setRunning] = useState<ScenarioId | null>(null);
  const [started, setStarted] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ scenario: ScenarioId; data: Report } | null>(null);

  useEffect(() => setToken(sessionStorage.getItem(TOKEN_KEY) ?? ""), []);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 500);
    return () => clearInterval(id);
  }, [running, started]);

  const run = async (scenario: ScenarioId) => {
    setRunning(scenario);
    setStarted(Date.now());
    setElapsed(0);
    setError(null);
    setReport(null);
    try {
      const res = await fetch("/api/run", {
        method: "POST",
        headers: { authorization: `Bearer ${token.trim()}`, "content-type": "application/json" },
        body: JSON.stringify({ scenario }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string; report?: unknown } | null;
      if (!res.ok) throw new Error(body?.error ?? `Run failed (${res.status})`);
      const parsed = ReportSchema.safeParse(body?.report);
      if (!parsed.success) throw new Error("The agent's report wasn't in the expected shape");
      setReport({ scenario, data: parsed.data });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Run failed");
    } finally {
      setRunning(null);
    }
  };

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[22px] font-semibold tracking-tight">Run the agent</h2>
        <p className="text-[13px] text-muted">Starts one real cycle on testnet. Results land in the log below.</p>
      </div>
      <div className="mt-4 rounded-xl border border-line bg-card p-5">
        <label className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted">Run token</span>
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              sessionStorage.setItem(TOKEN_KEY, e.target.value);
            }}
            placeholder="RUN_TOKEN (kept in this tab only)"
            className="min-w-[260px] flex-1 rounded-md border border-line bg-paper px-3 py-2 font-mono"
          />
        </label>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          {SCENARIO_IDS.map((id) => (
            <button
              key={id}
              type="button"
              disabled={!!running || !token.trim()}
              onClick={() => void run(id)}
              className="rounded-lg border border-line bg-paper p-4 text-left transition hover:border-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div className="font-semibold">{running === id ? `Running… ${elapsed}s` : SCENARIOS[id].label}</div>
              <div className="mt-1 text-[13px] text-muted">{SCENARIOS[id].expect}</div>
            </button>
          ))}
        </div>
        {running && (
          <p className="mt-4 text-sm text-muted">
            Buying the price feed over x402, asking Claude, then the guardian… usually 30–90 s (longer if the agent was asleep).
          </p>
        )}
        {error && <p className="mt-4 rounded-md border border-reject bg-reject-soft px-3 py-2 text-sm text-reject">{error}</p>}
        {report && <ReportView scenario={report.scenario} report={report.data} />}
      </div>
    </section>
  );
}

function ReportView({ scenario, report }: { scenario: ScenarioId; report: Report }) {
  const p = report.agent.proposal;
  const v = report.guardian?.verdict;
  const price = report.price;
  const priceTx = safeLink(price?.transaction ? hashscanTransactionUrl(price.transaction) : null);
  const execTx = safeLink(report.execution?.transactionUrl);
  const verdictTx = safeLink(v?.hcs.verdictTransactionUrl);
  const scheduleUrl = safeLink(v?.approval?.scheduleUrl);
  return (
    <div className="mt-5 grid gap-3 border-t border-line pt-5 text-[15px]">
      <div className="text-[13px] text-muted">{SCENARIOS[scenario].label}</div>
      <Step n={1} title="x402 data purchase">
        {price?.ok
          ? `Paid ${price.paidTinybars != null ? `${price.paidTinybars / 1e8} HBAR` : "the vendor"} for the HBAR/USD price.`
          : `No purchase: ${price?.reason ?? "skipped"}.`}{" "}
        {priceTx && <Ext href={priceTx}>settlement</Ext>}
      </Step>
      <Step n={2} title={`Claude: ${report.agent.decision}`}>
        {p && (
          <div className="font-semibold">
            {p.action} {p.amount} {p.asset} → {p.targetEns ?? p.target}
          </div>
        )}
        <div className="text-muted">“{report.agent.reasoning}”</div>
      </Step>
      {report.guardian && (
        <Step n={3} title="Guardian verdict">
          {v ? (
            <>
              <span className={`inline-block rounded-full border px-3 py-0.5 text-sm font-semibold ${OUTCOME_TONE[v.outcome] ?? ""}`}>{v.outcome}</span>{" "}
              {verdictTx && <Ext href={verdictTx}>on HCS</Ext>}
              <ul className="mt-2 list-disc pl-5 text-sm text-muted">
                {v.rulesFired.map((r) => (
                  <li key={r.rule}>
                    <span className="font-mono">{r.rule}</span>: {r.reason}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <span className="text-muted">{report.guardian.message ?? report.guardian.state}</span>
          )}
        </Step>
      )}
      {report.execution && (
        <Step n={4} title="Execution">
          {report.execution.kind === "executed" && <>Executed. {execTx && <Ext href={execTx}>transaction</Ext>}</>}
          {report.execution.kind === "cosigned" && (
            <>
              Agent co-signed vault schedule {report.execution.scheduleId}. Waiting for the human approver (see above).{" "}
              {scheduleUrl && <Ext href={scheduleUrl}>schedule</Ext>}
            </>
          )}
          {report.execution.kind === "none" && <span className="text-muted">{report.execution.reason}</span>}
        </Step>
      )}
      {report.next && <p className="text-sm text-muted">{report.next}</p>}
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[13px] font-semibold text-paper">{n}</div>
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        <div>{children}</div>
      </div>
    </div>
  );
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a className="text-sm underline" href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  );
}
