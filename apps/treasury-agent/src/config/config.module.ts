import { Global, Module, type DynamicModule } from "@nestjs/common";
import type { TreasuryAgentConfig } from "@mlinzi/shared";

export const TREASURY_CONFIG = Symbol("TREASURY_CONFIG");

/** Makes the validated TreasuryAgentConfig injectable everywhere. */
@Global()
@Module({})
export class ConfigModule {
  static forRoot(config: TreasuryAgentConfig): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: TREASURY_CONFIG, useValue: config }],
      exports: [TREASURY_CONFIG],
    };
  }
}
