import { Module } from "@nestjs/common";
import { ObservationService } from "../agent/observation.service";
import { ProposalAgent } from "../agent/proposal-agent.service";
import { ExecutorService } from "../executor/executor.service";
import { GuardianClient } from "../guardian-client/guardian-client.service";
import { PricePurchaseService } from "../market/price-purchase.service";
import { RunController } from "./run.controller";
import { RunService } from "./run.service";

@Module({
  controllers: [RunController],
  providers: [ObservationService, ProposalAgent, GuardianClient, ExecutorService, PricePurchaseService, RunService],
})
export class RunModule {}
