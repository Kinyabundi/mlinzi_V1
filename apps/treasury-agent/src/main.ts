import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  // Replaced by the zod config loader from @mlinzi/shared in Day 1, task 2.
  const port = Number(process.env.TREASURY_AGENT_PORT ?? 3002);
  await app.listen(port);
}

void bootstrap();
