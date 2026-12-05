import { timingSafeEqual } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import type { TreasuryAgentConfig } from "@mlinzi/shared";
import { TREASURY_CONFIG } from "../config/config.module";
import { z } from "zod";
import { GuardianClient, stateName } from "../guardian-client/guardian-client.service";
import { RunService, type RunReport } from "./run.service";

/** Untrusted input: an optional incoming request (e.g. a vendor's invoice) for the agent to weigh. */
const RunBody = z.object({ request: z.string().trim().min(1).max(2000).optional() }).strict();

@Controller()
export class RunController {
  constructor(
    private readonly runs: RunService,
    private readonly guardian: GuardianClient,
    @Inject(TREASURY_CONFIG) private readonly config: TreasuryAgentConfig,
  ) {}

  /** Runs cost Claude tokens and move testnet funds: on a public host, only the token holder may start one. */
  private authorize(header: string | undefined): void {
    const token = this.config.RUN_TOKEN;
    if (!token) return;
    const given = Buffer.from(header?.replace(/^Bearer\s+/i, "") ?? "");
    const expected = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException();
  }

  /** Manual trigger for the demo: run one treasury cycle now. */
  @Post("run")
  async run(@Body() body: unknown, @Headers("authorization") auth?: string): Promise<RunReport> {
    this.authorize(auth);
    const parsed = RunBody.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message));
    if (this.runs.busy) throw new ConflictException("A run is already in progress");
    return this.runs.runOnce(parsed.data.request);
  }

  /** Follow a guardian task, e.g. an escalation waiting for the human co-sign. */
  @Get("tasks/:id")
  async task(@Param("id") id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException("task id must be a UUID");
    const reply = await this.guardian.getTask(id);
    return { ...reply, state: stateName(reply.state) };
  }
}
