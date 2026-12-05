import { Module, type DynamicModule } from "@nestjs/common";
import type { DataAgentConfig } from "@mlinzi/shared";
import { DATA_AGENT_CONFIG } from "./config";
import { HealthModule } from "./health/health.module";
import { PriceController } from "./price/price.controller";

@Module({})
export class AppModule {
  static forRoot(config: DataAgentConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [HealthModule],
      controllers: [PriceController],
      providers: [{ provide: DATA_AGENT_CONFIG, useValue: config }],
    };
  }
}
