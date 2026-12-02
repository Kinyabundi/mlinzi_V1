import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { guardianConfigSchema, loadConfig, loadDotEnv } from "@mlinzi/shared";
import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  loadDotEnv();
  const config = loadConfig(guardianConfigSchema); // fails fast on bad/missing env
  const app = await NestFactory.create(AppModule);
  await app.listen(config.GUARDIAN_PORT);
}

void bootstrap();
