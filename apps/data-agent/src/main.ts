import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { dataAgentConfigSchema, loadConfig, loadDotEnv } from "@mlinzi/shared";
import { AppModule } from "./app.module";
import { PRICE_ROUTE } from "./price/price.controller";
import { pricePaywall } from "./x402";

async function bootstrap(): Promise<void> {
  loadDotEnv();
  const config = loadConfig(dataAgentConfigSchema); // fails fast on bad/missing env
  const app = await NestFactory.create(AppModule.forRoot(config));
  app.use(pricePaywall(config));
  app.enableShutdownHooks();
  await app.listen(config.DATA_AGENT_PORT);
  Logger.log(
    `Data agent on :${config.DATA_AGENT_PORT} — GET ${PRICE_ROUTE} costs ${config.X402_PRICE_TINYBARS / 1e8} HBAR via x402 → ${config.DATA_AGENT_ACCOUNT_ID}`,
    "DataAgent",
  );
}

void bootstrap();
