import { Module, type DynamicModule } from "@nestjs/common";
import type { GuardianConfig } from "@mlinzi/shared";
import { A2aModule } from "./a2a/a2a.module";
import { ConfigModule } from "./config/config.module";
import { HealthModule } from "./health/health.module";
import { InfraModule } from "./infra/infra.module";
import { TasksModule } from "./tasks/tasks.module";

@Module({})
export class AppModule {
  static forRoot(config: GuardianConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [ConfigModule.forRoot(config), InfraModule, TasksModule, A2aModule, HealthModule],
    };
  }
}
