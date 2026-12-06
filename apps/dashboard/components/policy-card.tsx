"use client";

import { useEffect, useState } from "react";

/** Mirrors PolicyConfig from @mlinzi/policy; the API route has already validated it. */
interface Limits {
  perTxEscalateAbove: number;
  perTxRejectAbove: number;
  dailyEscalateAbove: number;
  dailyRejectAbove: number;
}
interface Policy {
  limits: Record<"HBAR" | "USDC", Limits>;
  allowlist: string[];
  knownCounterparties: string[];
  vaultAccounts: string[];
  requireTargetEns: boolean;
  velocity: { windowMinutes: number; maxTransactions: number };
  unusualAmount: { multiplier: number; minHistory: number };
}

type Loaded = { guardian: string; policy: Policy } | { error: string } | null;

const HASHSCAN = "https://hashscan.io/testnet";

/** The guardian's live policy, read from the guardian itself (found through ENS). */
export function PolicyCard({ names }: { names: Map<string, string> }) {
  const [data, setData] = useState<Loaded>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/policy", { cache: "no-store" })
      .then(async (r) => (await r.json()) as Loaded)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData({ error: "Couldn't load the policy" }));
    return () => {
      alive = false;
    };
  }, []);

  if (!data) return <p className="rounded-xl border border-line bg-card p-5 text-muted">Asking the guardian for its policy…</p>;
  if ("error" in data) return <p className="rounded-xl border border-line bg-card p-5 text-reject">{data.error}</p>;
  const p = data.policy;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card
        title="Spending limits"
        note="Per payment and per day. Above the first number a human must co-sign; above the second it is refused."
      >
        <table className="w-full text-left text-[14px] tabular-nums">
          <thead className="text-[12px] text-muted">
            <tr>
              <th className="py-1 font-normal" />
              <th className="py-1 font-normal">Per payment</th>
              <th className="py-1 font-normal">Per day</th>
            </tr>
          </thead>
          <tbody>
            {(["USDC", "HBAR"] as const).map((asset) => {
              const l = p.limits[asset];
              return (
                <tr key={asset} className="border-t border-line">
                  <td className="py-2 font-semibold">{asset}</td>
                  <td className="py-2">
                    <Range escalate={l.perTxEscalateAbove} reject={l.perTxRejectAbove} />
                  </td>
                  <td className="py-2">
                    <Range escalate={l.dailyEscalateAbove} reject={l.dailyRejectAbove} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-3 text-[12px] text-muted">
          <span className="text-escalate">escalate</span> above · <span className="text-reject">reject</span> above. Vault deposits are not
          spending and skip these.
        </p>
      </Card>

      <Card title="Allowlist" note="The only accounts the treasury may ever pay. Anything else is rejected.">
        <ul className="grid gap-2">
          {p.allowlist.map((id) => (
            <li key={id} className="flex flex-wrap items-baseline justify-between gap-2 text-[14px]">
              <a className="font-mono hover:underline" href={`${HASHSCAN}/account/${id}`} target="_blank" rel="noreferrer">
                {names.get(id) ?? id}
              </a>
              <span className="text-[12px] text-muted">
                {p.vaultAccounts.includes(id) ? "vault" : p.knownCounterparties.includes(id) ? "known counterparty" : "allowlisted, new"}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12px] text-muted">
          A first payment to an allowlisted account that isn&apos;t a known counterparty escalates.
        </p>
      </Card>

      <Card title="Other checks" note="Every rule runs on every proposal; the most severe outcome wins.">
        <ul className="grid gap-2 text-[14px]">
          <Rule outcome="REJECT">Target&apos;s ENS name doesn&apos;t verify (ENSIP-28 record + signed consent)</Rule>
          {p.requireTargetEns && <Rule outcome="ESCALATE">Transfer to a target with no ENS name</Rule>}
          <Rule outcome="REJECT">Vault deposit that isn&apos;t going to the vault</Rule>
          <Rule outcome="ESCALATE">
            {p.velocity.maxTransactions}+ payments in {p.velocity.windowMinutes} min
          </Rule>
          <Rule outcome="ESCALATE">
            Over {p.unusualAmount.multiplier}× the median payment (after {p.unusualAmount.minHistory} payments)
          </Rule>
        </ul>
      </Card>

      <p className="text-[12px] text-muted lg:col-span-3">
        Served live by the guardian at{" "}
        <a className="font-mono underline" href={`${data.guardian}/policy`} target="_blank" rel="noreferrer">
          {data.guardian}/policy
        </a>
        , found through ENS. The policy is plain code with no LLM: Claude can propose anything, but only this decides.
      </p>
    </div>
  );
}

function Card({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-card p-5">
      <h3 className="text-[17px] font-semibold">{title}</h3>
      <p className="mt-1 text-[13px] text-muted">{note}</p>
      <div className="mt-4">{children}</div>
    </div>
  );
}

function Range({ escalate, reject }: { escalate: number; reject: number }) {
  return (
    <span>
      <span className="text-escalate">&gt;{escalate}</span> · <span className="text-reject">&gt;{reject}</span>
    </span>
  );
}

function Rule({ outcome, children }: { outcome: "REJECT" | "ESCALATE"; children: React.ReactNode }) {
  return (
    <li className="flex items-baseline gap-2">
      <span className={`w-20 shrink-0 text-[12px] font-semibold ${outcome === "REJECT" ? "text-reject" : "text-escalate"}`}>{outcome}</span>
      <span>{children}</span>
    </li>
  );
}
