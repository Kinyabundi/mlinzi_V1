import { Module } from "@nestjs/common";
import type { GuardianConfig } from "@mlinzi/shared";
import { GUARDIAN_CONFIG } from "../config/config.module";
import { loadPolicyConfig } from "./policy-config";
import { PolicyController } from "./policy.controller";
import { POLICY_CONFIG, ReviewService } from "./review.service";

@Module({
  controllers: [PolicyController],
  providers: [
    ReviewService,
    {
      provide: POLICY_CONFIG,
      inject: [GUARDIAN_CONFIG],
      useFactory: (config: GuardianConfig) => loadPolicyConfig(config),
    },
  ],
  exports: [ReviewService],
})
export class ReviewModule {}
