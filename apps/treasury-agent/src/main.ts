import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { loadConfig, loadDotEnv, treasuryAgentConfigSchema } from "@mlinzi/shared";
import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  loadDotEnv();
  const config = loadConfig(treasuryAgentConfigSchema); // fails fast on bad/missing env
  const app = await NestFactory.create(AppModule.forRoot(config));
  app.enableShutdownHooks();
  await app.listen(config.TREASURY_AGENT_PORT);
  Logger.log(`Treasury agent on :${config.TREASURY_AGENT_PORT} — POST /run to trigger a cycle`, "TreasuryAgent");
}

void bootstrap();
