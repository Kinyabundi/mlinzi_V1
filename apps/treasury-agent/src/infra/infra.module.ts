import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import Anthropic from "@anthropic-ai/sdk";
import { createTestnetClient, type HederaClient } from "@mlinzi/hedera";
import type { TreasuryAgentConfig } from "@mlinzi/shared";
import { TREASURY_CONFIG } from "../config/config.module";

export const HEDERA_CLIENT = Symbol("HEDERA_CLIENT");
export const ANTHROPIC = Symbol("ANTHROPIC");

/** The agent signs as the treasury hot account. It holds no vault key on its own. */
@Global()
@Module({
  providers: [
    {
      provide: HEDERA_CLIENT,
      inject: [TREASURY_CONFIG],
      useFactory: (config: TreasuryAgentConfig) =>
        createTestnetClient({
          network: config.HEDERA_NETWORK,
          accountId: config.TREASURY_HOT_ACCOUNT_ID,
          privateKey: config.TREASURY_HOT_PRIVATE_KEY,
        }),
    },
    {
      provide: ANTHROPIC,
      inject: [TREASURY_CONFIG],
      useFactory: (config: TreasuryAgentConfig) => new Anthropic({ apiKey: config.ANTHROPIC_API_KEY }),
    },
  ],
  exports: [HEDERA_CLIENT, ANTHROPIC],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(@Inject(HEDERA_CLIENT) private readonly hedera: HederaClient) {}

  onApplicationShutdown(): void {
    this.hedera.close();
  }
}
