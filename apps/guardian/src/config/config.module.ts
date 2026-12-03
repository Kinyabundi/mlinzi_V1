import { Global, Module, type DynamicModule } from "@nestjs/common";
import type { GuardianConfig } from "@mlinzi/shared";

export const GUARDIAN_CONFIG = Symbol("GUARDIAN_CONFIG");

/** Makes the validated GuardianConfig injectable everywhere. */
@Global()
@Module({})
export class ConfigModule {
  static forRoot(config: GuardianConfig): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: GUARDIAN_CONFIG, useValue: config }],
      exports: [GUARDIAN_CONFIG],
    };
  }
}
