import type { PolicyConfig } from "@mlinzi/policy";
import { PolicyController } from "./policy.controller";

describe("PolicyController", () => {
  it("serves the policy the guardian enforces", () => {
    const policy = { allowlist: ["0.0.1"] } as unknown as PolicyConfig;
    expect(new PolicyController(policy).get()).toBe(policy);
  });
});
