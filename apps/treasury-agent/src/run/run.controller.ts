import { BadRequestException, Body, ConflictException, Controller, Get, Param, Post } from "@nestjs/common";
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
  ) {}

  /** Manual trigger for the demo: run one treasury cycle now. */
  @Post("run")
  async run(@Body() body: unknown): Promise<RunReport> {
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
