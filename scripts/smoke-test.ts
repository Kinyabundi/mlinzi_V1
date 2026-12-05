/**
 * Sends three proposals to the guardian over A2A — one per verdict — and prints
 * each verdict, task state, HCS sequence number and HashScan link.
 *
 *   pnpm smoke            (guardian must be running: pnpm --filter @mlinzi/guardian start)
 *
 * Targets come from .env, never hard-coded:
 *   ALLOW    — small payment to the data agent (allowlisted, known counterparty)
 *   ESCALATE — payment above the per-tx limit; scheduled out of the 2-of-2 vault
 *   REJECT   — payment to the operator account, which is not on the allowlist
 *
 * Note: the velocity rule escalates after 5 allowed moves in 10 minutes, so
 * running this more than ~5 times in quick succession turns ALLOW into ESCALATE.
 */
import { randomUUID } from "node:crypto";
import { Role, TaskState, type Task } from "@a2a-js/sdk";
import { ClientFactory } from "@a2a-js/sdk/client";
import { hashscanTopicUrl } from "@mlinzi/hedera";
import { loadConfig, loadDotEnv, policyListFields, type Proposal, type VerdictOutcome } from "@mlinzi/shared";
import { z } from "zod";

const schema = z.object({
  GUARDIAN_URL: z.url(),
  HCS_TOPIC_ID: z.string().min(1),
  HEDERA_OPERATOR_ID: z.string().min(1),
  DATA_AGENT_ACCOUNT_ID: z.string().min(1),
  ENS_TEAM_NAME: z.string().regex(/\.eth$/),
  ...policyListFields,
});

const VerdictArtifact = z.object({
  outcome: z.enum(["ALLOW", "ESCALATE", "REJECT"]),
  rulesFired: z.array(z.object({ rule: z.string(), reason: z.string() })),
  hcs: z.object({ verdictSequenceNumber: z.number(), verdictTransactionUrl: z.string() }),
  approval: z.object({ scheduleId: z.string(), scheduleUrl: z.string(), from: z.string() }).optional(),
});

interface Case {
  name: string;
  expected: VerdictOutcome;
  proposal: Proposal;
}

const STATE_NAME: Partial<Record<TaskState, string>> = {
  [TaskState.TASK_STATE_COMPLETED]: "completed",
  [TaskState.TASK_STATE_INPUT_REQUIRED]: "input-required",
  [TaskState.TASK_STATE_FAILED]: "failed",
};

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  const config = loadConfig(schema);
  if (config.POLICY_ALLOWLIST.includes(config.HEDERA_OPERATOR_ID)) {
    throw new Error("The operator is allowlisted, so the REJECT case can't use it as an unknown target");
  }

  const cases: Case[] = [
    {
      name: "allow",
      expected: "ALLOW",
      proposal: {
        action: "TRANSFER",
        amount: 1,
        asset: "USDC",
        target: config.DATA_AGENT_ACCOUNT_ID,
        targetEns: `data.${config.ENS_TEAM_NAME}`,
        reasoning: "Pay the data agent for today's price feed",
      },
    },
    {
      name: "escalate",
      expected: "ESCALATE",
      proposal: {
        action: "TRANSFER",
        amount: 12,
        asset: "USDC",
        target: config.DATA_AGENT_ACCOUNT_ID,
        targetEns: `data.${config.ENS_TEAM_NAME}`,
        reasoning: "Prepay the data agent for a month of price feeds",
      },
    },
    {
      name: "reject",
      expected: "REJECT",
      proposal: {
        action: "TRANSFER",
        amount: 1,
        asset: "USDC",
        target: config.HEDERA_OPERATOR_ID,
        reasoning: "Send funds to an account the treasury has never been allowed to pay",
      },
    },
    {
      name: "ens-spoof",
      expected: "REJECT",
      proposal: {
        action: "TRANSFER",
        amount: 1,
        asset: "USDC",
        target: config.DATA_AGENT_ACCOUNT_ID,
        // A real fleet name, but it lists a different account: ENSIP-28 must fail.
        targetEns: `guardian.${config.ENS_TEAM_NAME}`,
        reasoning: "Pay the account claimed under the wrong ENS name",
      },
    },
  ];

  const client = await new ClientFactory().createFromUrl(config.GUARDIAN_URL);
  console.log(`Guardian: ${config.GUARDIAN_URL}   HCS topic: ${hashscanTopicUrl(config.HCS_TOPIC_ID)}\n`);

  let failures = 0;
  const schedules: string[] = [];
  for (const c of cases) {
    const result = await client.sendMessage({
      tenant: "",
      message: {
        messageId: randomUUID(),
        contextId: "",
        taskId: "",
        role: Role.ROLE_USER,
        parts: [{ content: { $case: "data", value: c.proposal }, metadata: undefined, filename: "", mediaType: "application/json" }],
        metadata: undefined,
        extensions: [],
        referenceTaskIds: [],
      },
      configuration: undefined,
      metadata: undefined,
    });

    if (!("status" in result)) throw new Error(`${c.name}: guardian replied with a message, not a task`);
    const task: Task = result;
    const state = task.status?.state;
    const content = task.artifacts.find((a) => a.name === "verdict")?.parts[0]?.content;
    const verdict = VerdictArtifact.safeParse(content?.$case === "data" ? content.value : undefined);
    if (!verdict.success) {
      const text = task.status?.message?.parts[0]?.content;
      throw new Error(`${c.name}: no verdict artifact (${text?.$case === "text" ? text.value : "no message"})`);
    }

    const v = verdict.data;
    const ok = v.outcome === c.expected;
    if (!ok) failures++;
    console.log(`${ok ? "✓" : "✗"} ${c.name.padEnd(8)} expected ${c.expected.padEnd(8)} got ${v.outcome.padEnd(8)} task=${STATE_NAME[state ?? TaskState.UNRECOGNIZED] ?? String(state)}`);
    console.log(`    task ${task.id}   HCS #${v.hcs.verdictSequenceNumber}`);
    console.log(`    ${v.hcs.verdictTransactionUrl}`);
    if (v.rulesFired.length) console.log(`    rules: ${v.rulesFired.map((r) => `${r.rule} (${r.reason})`).join("; ")}`);
    if (v.approval) {
      schedules.push(v.approval.scheduleId);
      console.log(`    co-sign: schedule ${v.approval.scheduleId} (from vault ${v.approval.from})  ${v.approval.scheduleUrl}`);
    }
    console.log();
  }

  if (failures) {
    console.error(`${failures} case(s) did not match. If ALLOW escalated on 'velocity', wait 10 minutes and retry.`);
    process.exit(1);
  }
  console.log("All verdicts match and are on HCS.");
  for (const id of schedules) {
    console.log(`\nTo execute the escalated move, both signers must sign within 30 minutes:`);
    console.log(`  pnpm schedule:sign ${id} --as agent`);
    console.log(`  pnpm schedule:sign ${id} --as approver`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
