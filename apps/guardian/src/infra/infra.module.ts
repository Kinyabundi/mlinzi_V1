import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { createDbClient, type PrismaClient } from "@mlinzi/db";
import { createTestnetClient, type HederaClient } from "@mlinzi/hedera";
import type { GuardianConfig } from "@mlinzi/shared";
import { GUARDIAN_CONFIG } from "../config/config.module";

export const DB = Symbol("DB");
export const HEDERA_CLIENT = Symbol("HEDERA_CLIENT");
export const ENS_CLIENT = Symbol("ENS_CLIENT");

/** Database and Hedera client, built from validated config. The guardian signs as its own account. */
@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [GUARDIAN_CONFIG],
      useFactory: (config: GuardianConfig) => createDbClient(config.DATABASE_URL),
    },
    {
      provide: HEDERA_CLIENT,
      inject: [GUARDIAN_CONFIG],
      useFactory: (config: GuardianConfig) =>
        createTestnetClient({
          network: config.HEDERA_NETWORK,
          accountId: config.GUARDIAN_ACCOUNT_ID,
          privateKey: config.GUARDIAN_PRIVATE_KEY,
        }),
    },
    {
      // Read-only Sepolia client for ENS lookups. Holds no key.
      provide: ENS_CLIENT,
      inject: [GUARDIAN_CONFIG],
      useFactory: (config: GuardianConfig): PublicClient =>
        createPublicClient({ chain: sepolia, transport: http(config.SEPOLIA_RPC_URL) }) as PublicClient,
    },
  ],
  exports: [DB, HEDERA_CLIENT, ENS_CLIENT],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: PrismaClient,
    @Inject(HEDERA_CLIENT) private readonly hedera: HederaClient,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    this.hedera.close();
    await this.db.$disconnect();
  }
}
