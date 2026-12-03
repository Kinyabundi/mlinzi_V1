import { Module } from "@nestjs/common";
import { DefaultRequestHandler, type TaskStore } from "@a2a-js/sdk/server";
import type { GuardianConfig } from "@mlinzi/shared";
import { GUARDIAN_CONFIG } from "../config/config.module";
import { ApprovalsModule } from "../approvals/approvals.module";
import { ReviewModule } from "../review/review.module";
import { TASK_STORE } from "../tasks/tasks.module";
import { buildAgentCard } from "./agent-card";
import { GuardianExecutor } from "./guardian.executor";

export const A2A_REQUEST_HANDLER = Symbol("A2A_REQUEST_HANDLER");

@Module({
  imports: [ReviewModule, ApprovalsModule],
  providers: [
    GuardianExecutor,
    {
      provide: A2A_REQUEST_HANDLER,
      inject: [GUARDIAN_CONFIG, GuardianExecutor, TASK_STORE],
      // Task state lives in memory; the durable record is Postgres + HCS.
      useFactory: (config: GuardianConfig, executor: GuardianExecutor, store: TaskStore) =>
        new DefaultRequestHandler(buildAgentCard(config.GUARDIAN_URL, config.HCS_TOPIC_ID), store, executor),
    },
  ],
  exports: [A2A_REQUEST_HANDLER],
})
export class A2aModule {}
