import { Module, type DynamicModule } from "@nestjs/common";
import type { TreasuryAgentConfig } from "@mlinzi/shared";
import { ConfigModule } from "./config/config.module";
import { HealthModule } from "./health/health.module";
import { InfraModule } from "./infra/infra.module";
import { RunModule } from "./run/run.module";

@Module({})
export class AppModule {
  static forRoot(config: TreasuryAgentConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [ConfigModule.forRoot(config), InfraModule, RunModule, HealthModule],
    };
  }
}
