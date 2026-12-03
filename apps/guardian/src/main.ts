import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AGENT_CARD_PATH } from "@a2a-js/sdk";
import type { DefaultRequestHandler } from "@a2a-js/sdk/server";
import { agentCardHandler, jsonRpcHandler, UserBuilder } from "@a2a-js/sdk/server/express";
import { guardianConfigSchema, loadConfig, loadDotEnv } from "@mlinzi/shared";
import { A2A_REQUEST_HANDLER } from "./a2a/a2a.module";
import { JSONRPC_PATH } from "./a2a/agent-card";
import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  loadDotEnv();
  const config = loadConfig(guardianConfigSchema); // fails fast on bad/missing env

  // The A2A handlers parse their own JSON bodies.
  const app = await NestFactory.create(AppModule.forRoot(config), { bodyParser: false });
  const handler = app.get<DefaultRequestHandler>(A2A_REQUEST_HANDLER);

  app.use(`/${AGENT_CARD_PATH}`, agentCardHandler({ agentCardProvider: handler }));
  app.use(JSONRPC_PATH, jsonRpcHandler({ requestHandler: handler, userBuilder: UserBuilder.noAuthentication }));
  app.enableShutdownHooks();

  await app.listen(config.GUARDIAN_PORT);
  Logger.log(`Agent Card: ${new URL(AGENT_CARD_PATH, config.GUARDIAN_URL).toString()}`, "Guardian");
}

void bootstrap();
