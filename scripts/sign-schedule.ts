/**
 * Adds one signature to a pending scheduled transaction (an escalated move).
 * The vault needs two: the treasury agent's and the human approver's. When the
 * second lands, Hedera executes the transfer.
 *
 *   pnpm schedule:sign <scheduleId> --as agent      # uses TREASURY_HOT_PRIVATE_KEY from .env
 *   pnpm schedule:sign <scheduleId> --as approver   # prompts for the approver key (hidden, never stored)
 *
 * Day 3 replaces the approver path with HashPack signing from the dashboard.
 */
import { ScheduleId, ScheduleSignTransaction } from "@hashgraph/sdk";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { createTestnetClient, getSchedule, hashscanScheduleUrl, scheduleStatus } from "@mlinzi/hedera";
import { hederaNetworkFields, loadConfig, loadDotEnv } from "@mlinzi/shared";
import { z } from "zod";

const schema = z.object({
  ...hederaNetworkFields,
  TREASURY_HOT_ACCOUNT_ID: z.string().min(1),
  TREASURY_HOT_PRIVATE_KEY: z.string().min(1),
  APPROVER_ACCOUNT_ID: z.string().min(1),
});

/** Read a line without echoing it to the terminal. */
function promptHidden(question: string): Promise<string> {
  process.stdout.write(question);
  const muted = new Writable({ write: (_chunk, _enc, cb) => cb() });
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
  return new Promise((resolve) => {
    rl.question("", (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  const config = loadConfig(schema);
  const scheduleId = process.argv[2];
  const asIndex = process.argv.indexOf("--as");
  const role = asIndex >= 0 ? process.argv[asIndex + 1] : undefined;
  if (!scheduleId || !/^0\.0\.\d+$/.test(scheduleId) || (role !== "agent" && role !== "approver")) {
    throw new Error("Usage: pnpm schedule:sign <scheduleId> --as agent|approver");
  }

  const signer =
    role === "agent"
      ? { accountId: config.TREASURY_HOT_ACCOUNT_ID, privateKey: config.TREASURY_HOT_PRIVATE_KEY }
      : { accountId: config.APPROVER_ACCOUNT_ID, privateKey: await promptHidden(`Approver private key for ${config.APPROVER_ACCOUNT_ID}: `) };

  const client = createTestnetClient({ network: config.HEDERA_NETWORK, ...signer });
  try {
    const response = await new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(scheduleId)).execute(client);
    const receipt = await response.getReceipt(client);
    console.log(`✓ signed as ${role} (${signer.accountId}): ${receipt.status.toString()}`);
  } finally {
    client.close();
  }

  // Give the mirror node a moment, then report where the schedule stands.
  await sleep(5000);
  const info = await getSchedule(config.HEDERA_MIRROR_NODE_URL, scheduleId);
  if (info) {
    const status = scheduleStatus(info, new Date());
    console.log(`  schedule ${scheduleId}: ${status} (${info.signatures.length} signature(s))  ${hashscanScheduleUrl(scheduleId)}`);
    if (status === "PENDING") console.log("  waiting for the other signer.");
  }
}

main().catch((e: unknown) => {
  // SDK errors carry a status like SCHEDULE_ALREADY_EXECUTED; never the key.
  console.error(e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
