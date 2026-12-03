import { Global, Module } from "@nestjs/common";
import { InMemoryTaskStore } from "@a2a-js/sdk/server";
import { TaskRegistry } from "./task-registry.service";

export const TASK_STORE = Symbol("TASK_STORE");

@Global()
@Module({
  providers: [
    { provide: TASK_STORE, useFactory: () => new InMemoryTaskStore() },
    { provide: TaskRegistry, inject: [TASK_STORE], useFactory: (store: InMemoryTaskStore) => new TaskRegistry(store) },
  ],
  exports: [TASK_STORE, TaskRegistry],
})
export class TasksModule {}
