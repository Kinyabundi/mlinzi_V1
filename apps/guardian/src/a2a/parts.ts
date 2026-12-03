import { randomUUID } from "node:crypto";
import { Role, TaskState, type Message, type Part, type TaskStatus } from "@a2a-js/sdk";
import { ProposalSchema, type Proposal, type VerdictOutcome } from "@mlinzi/shared";

export const textPart = (text: string): Part => ({
  content: { $case: "text", value: text },
  metadata: undefined,
  filename: "",
  mediaType: "text/plain",
});

export const dataPart = (data: Record<string, unknown>): Part => ({
  content: { $case: "data", value: data },
  metadata: undefined,
  filename: "",
  mediaType: "application/json",
});

export function agentMessage(taskId: string, contextId: string, parts: Part[]): Message {
  return {
    messageId: randomUUID(),
    contextId,
    taskId,
    role: Role.ROLE_AGENT,
    parts,
    metadata: undefined,
    extensions: [],
    referenceTaskIds: [],
  };
}

export const taskStatus = (state: TaskState, message?: Message): TaskStatus => ({
  state,
  message,
  timestamp: new Date().toISOString(),
});

/** ALLOW → completed, ESCALATE → input-required (awaiting co-sign), REJECT → failed. */
export const STATE_FOR_OUTCOME: Record<VerdictOutcome, TaskState> = {
  ALLOW: TaskState.TASK_STATE_COMPLETED,
  ESCALATE: TaskState.TASK_STATE_INPUT_REQUIRED,
  REJECT: TaskState.TASK_STATE_FAILED,
};

export type ProposalParse = { ok: true; proposal: Proposal } | { ok: false; issues: string[] };

/**
 * Pull a Proposal out of an incoming message. Accepts a data part, or a text
 * part containing JSON. Everything is untrusted and validated with zod.
 */
export function parseProposalFromMessage(message: Message): ProposalParse {
  let candidate: unknown;
  for (const part of message.parts) {
    if (part.content?.$case === "data") {
      candidate = part.content.value;
      break;
    }
    if (part.content?.$case === "text") {
      try {
        candidate = JSON.parse(part.content.value);
        break;
      } catch {
        // not JSON — keep looking
      }
    }
  }
  if (candidate === undefined) {
    return { ok: false, issues: ["message has no data part or JSON text part"] };
  }
  const parsed = ProposalSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, proposal: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((i) => `${i.path.map(String).join(".") || "(proposal)"}: ${i.message}`),
  };
}
