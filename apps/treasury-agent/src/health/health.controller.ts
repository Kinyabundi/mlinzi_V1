import { Controller, Get } from "@nestjs/common";

export interface HealthStatus {
  service: string;
  status: "ok";
}

@Controller("health")
export class HealthController {
  @Get()
  check(): HealthStatus {
    return { service: "treasury-agent", status: "ok" };
  }
}
