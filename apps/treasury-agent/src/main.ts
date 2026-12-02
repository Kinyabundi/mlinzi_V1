import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { loadConfig, loadDotEnv, treasuryAgentConfigSchema } from "@mlinzi/shared";
import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  loadDotEnv();
  const config = loadConfig(treasuryAgentConfigSchema); // fails fast on bad/missing env
  const app = await NestFactory.create(AppModule);
  await app.listen(config.TREASURY_AGENT_PORT);
}

void bootstrap();
