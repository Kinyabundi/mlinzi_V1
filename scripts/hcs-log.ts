/**
 * Prints Mlinzi's decision log from the public HCS topic (via the mirror node),
 * newest first, one readable line per message.
 *
 *   pnpm hcs:log            # last 25
 *   pnpm hcs:log 60         # last 60
 *   pnpm hcs:log --json     # full JSON of each entry
 */
import { getTopicLog, hashscanTopicUrl, type TopicLogMessage } from "@mlinzi/hedera";
import { loadConfig, loadDotEnv } from "@mlinzi/shared";
import { z } from "zod";

const schema = z.object({ HEDERA_MIRROR_NODE_URL: z.url(), HCS_TOPIC_ID: z.string().min(1) });

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

function describe(m: TopicLogMessage): string {
  const e = m.entry;
  if (!e) return "(not a Mlinzi entry)";
  const d = e.data;
  switch (e.kind) {
    case "PROPOSAL":
      return `${str(d.action)} ${str(d.amount)} ${str(d.asset)} → ${str(d.target)}  "${str(d.reasoning).slice(0, 70)}"`;
    case "VERDICT": {
      const rules = Array.isArray(d.rulesFired)
        ? d.rulesFired.map((r) => (r && typeof r === "object" && "rule" in r ? str(r.rule) : "")).filter(Boolean)
        : [];
      return `${str(d.outcome)}${rules.length ? `  (${rules.join(", ")})` : ""}`;
    }
    case "EXECUTION":
      if (d.event === "x402_price_purchase")
        return `x402: paid ${typeof d.paidTinybars === "number" ? d.paidTinybars / 1e8 : "?"} HBAR for HBAR/USD ${str(d.usdPerHbar)}  tx ${str(d.transactionId)}`;
      if (d.event === "x402_payment_refused") return `x402 refused: ${str(d.reason)}`;
      return `${str(d.event)}: ${str(d.amount)} ${str(d.asset)} → ${str(d.target)}  ${str(d.status)}  tx ${str(d.transactionId)}`;
    default:
      return [str(d.event), d.scheduleId ? `schedule ${str(d.scheduleId)}` : "", str(d.result || d.status)].filter(Boolean).join("  ");
  }
}

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  const config = loadConfig(schema);
  const limitArg = process.argv.slice(2).find((a) => /^\d+$/.test(a));
  const json = process.argv.includes("--json");
  const messages = await getTopicLog(config.HEDERA_MIRROR_NODE_URL, config.HCS_TOPIC_ID, Number(limitArg ?? 25));

  console.log(`HCS topic ${config.HCS_TOPIC_ID}  ${hashscanTopicUrl(config.HCS_TOPIC_ID)}\n`);
  for (const m of messages) {
    const when = new Date(Number(m.consensusTimestamp) * 1000).toLocaleString();
    const who = m.entry?.service ?? "?";
    const kind = m.entry?.kind ?? "?";
    console.log(`#${String(m.sequenceNumber).padEnd(4)} ${when}  ${who.padEnd(14)} ${kind.padEnd(12)} ${describe(m)}`);
    if (json && m.entry) console.log(`      ${JSON.stringify(m.entry.data)}`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
