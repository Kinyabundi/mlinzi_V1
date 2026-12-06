import { Controller, Get, Inject } from "@nestjs/common";
import type { PolicyConfig } from "@mlinzi/policy";
import { POLICY_CONFIG } from "./review.service";

/**
 * The policy the guardian enforces, for anyone to read (limits and public
 * account IDs only; no keys). Transparency: the rules are not a secret.
 */
@Controller("policy")
export class PolicyController {
  constructor(@Inject(POLICY_CONFIG) private readonly policy: PolicyConfig) {}

  @Get()
  get(): PolicyConfig {
    return this.policy;
  }
}
