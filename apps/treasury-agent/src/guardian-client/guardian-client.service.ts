import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { Role, TaskState, type Task } from "@a2a-js/sdk";
import { ClientFactory, type Client } from "@a2a-js/sdk/client";
import { GuardianVerdictSchema, type GuardianVerdict, type Proposal } from "@mlinzi/shared";
import { DiscoveryService } from "../agent/discovery.service";

export const TERMINAL_STATES = new Set([
  TaskState.TASK_STATE_COMPLETED,
  TaskState.TASK_STATE_FAILED,
  TaskState.TASK_STATE_CANCELED,
  TaskState.TASK_STATE_REJECTED,
]);

export const STATE_NAMES: Partial<Record<TaskState, string>> = {
  [TaskState.TASK_STATE_SUBMITTED]: "submitted",
  [TaskState.TASK_STATE_WORKING]: "working",
  [TaskState.TASK_STATE_COMPLETED]: "completed",
  [TaskState.TASK_STATE_FAILED]: "failed",
  [TaskState.TASK_STATE_INPUT_REQUIRED]: "input-required",
  [TaskState.TASK_STATE_CANCELED]: "canceled",
  [TaskState.TASK_STATE_REJECTED]: "rejected",
};

export const stateName = (s: TaskState | undefined) => (s === undefined ? "unknown" : (STATE_NAMES[s] ?? String(s)));

export interface GuardianReply {
  taskId: string;
  state: TaskState | undefined;
  /** Guardian's status message (e.g. why a review couldn't complete). */
  message: string | undefined;
  /** Absent when the guardian failed before reaching a verdict (e.g. invalid input). */
  verdict: GuardianVerdict | undefined;
}

/** Extract the verdict and status text from a guardian task. Guardian output is validated like any external input. */
export function readGuardianTask(task: Task): GuardianReply {
  const content = task.artifacts.find((a) => a.name === "verdict")?.parts[0]?.content;
  const parsed = GuardianVerdictSchema.safeParse(content?.$case === "data" ? content.value : undefined);
  const text = task.status?.message?.parts.find((p) => p.content?.$case === "text")?.content;
  return {
    taskId: task.id,
    state: task.status?.state,
    message: text?.$case === "text" ? text.value : undefined,
    verdict: parsed.success ? parsed.data : undefined,
  };
}

/**
 * A2A client for the guardian's review_proposal skill. Discovers the guardian
 * from its Agent Card, sends one proposal per task, and follows task state.
 */
@Injectable()
export class GuardianClient {
  private client?: Promise<Client>;

  constructor(private readonly discovery: DiscoveryService) {}

  /** Agent Card URL comes from ENS: agent-endpoint[a2a] on guardian.<team>. */
  private connect(): Promise<Client> {
    this.client ??= this.discovery
      .fleet()
      .then((fleet) => {
        if (!fleet.guardian.endpoint) throw new Error(`no A2A endpoint for ${fleet.guardian.ens}`);
        return new ClientFactory().createFromUrl(fleet.guardian.endpoint, "");
      })
      .catch((e: unknown) => {
        this.client = undefined; // retry next time
        throw e;
      });
    return this.client;
  }

  async review(proposal: Proposal): Promise<GuardianReply> {
    const client = await this.connect();
    const result = await client.sendMessage({
      tenant: "",
      message: {
        messageId: randomUUID(),
        contextId: "",
        taskId: "",
        role: Role.ROLE_USER,
        parts: [{ content: { $case: "data", value: proposal }, metadata: undefined, filename: "", mediaType: "application/json" }],
        metadata: undefined,
        extensions: [],
        referenceTaskIds: [],
      },
      configuration: undefined,
      metadata: undefined,
    });
    if (!("status" in result)) throw new Error("Guardian replied with a message, not a task");
    return readGuardianTask(result);
  }

  /** Current state of a task (e.g. an escalation waiting for the human co-sign). */
  async getTask(taskId: string): Promise<GuardianReply> {
    const client = await this.connect();
    return readGuardianTask(await client.getTask({ tenant: "", id: taskId, historyLength: 0 }));
  }
}
