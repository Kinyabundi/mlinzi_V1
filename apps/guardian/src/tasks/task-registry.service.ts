import { Injectable, Logger } from "@nestjs/common";
import { TaskState } from "@a2a-js/sdk";
import type { ServerCallContext, TaskStore } from "@a2a-js/sdk/server";
import { agentMessage, dataPart, taskStatus, textPart } from "../a2a/parts";

/**
 * Lets code outside an A2A request (the approvals poller) move a task to its
 * final state. The task store is scoped per caller, so we remember the call
 * context of each task that is waiting on a co-sign. In-memory, like the
 * store itself; Postgres + HCS are the durable record.
 */
@Injectable()
export class TaskRegistry {
  private readonly logger = new Logger(TaskRegistry.name);
  private readonly contexts = new Map<string, ServerCallContext>();

  constructor(readonly store: TaskStore) {}

  remember(taskId: string, context: ServerCallContext): void {
    this.contexts.set(taskId, context);
  }

  /** Returns false if the task is unknown (e.g. the guardian restarted). */
  async finish(taskId: string, state: TaskState, text: string, data?: Record<string, unknown>): Promise<boolean> {
    const context = this.contexts.get(taskId);
    const task = context ? await this.store.load(taskId, context) : undefined;
    if (!context || !task) {
      this.logger.warn(`task ${taskId} not in memory; recorded in db and HCS only`);
      return false;
    }
    const message = agentMessage(taskId, task.contextId, data ? [textPart(text), dataPart(data)] : [textPart(text)]);
    await this.store.save({ ...task, status: taskStatus(state, message), history: [...task.history, message] }, context);
    if (state !== TaskState.TASK_STATE_INPUT_REQUIRED) this.contexts.delete(taskId);
    return true;
  }
}
