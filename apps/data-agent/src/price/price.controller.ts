import { Controller, Get, Inject } from "@nestjs/common";
import { getHbarUsdRate } from "@mlinzi/hedera/mirror";
import type { DataAgentConfig } from "@mlinzi/shared";
import { DATA_AGENT_CONFIG } from "../config";

export const PRICE_ROUTE = "/price/hbar-usd";

export interface PriceSignal {
  pair: "HBAR/USD";
  usdPerHbar: number;
  source: string;
  /** Unix seconds when Hedera's current network rate expires. */
  validUntil: number;
  at: string;
}

/** Paid endpoint — the x402 middleware in main.ts runs before this and settles payment first. */
@Controller()
export class PriceController {
  constructor(@Inject(DATA_AGENT_CONFIG) private readonly config: DataAgentConfig) {}

  @Get(PRICE_ROUTE)
  async price(): Promise<PriceSignal> {
    const rate = await getHbarUsdRate(this.config.HEDERA_MIRROR_NODE_URL);
    return {
      pair: "HBAR/USD",
      usdPerHbar: rate.usdPerHbar,
      source: "Hedera network exchange-rate file, via the mirror node",
      validUntil: rate.expiresAt,
      at: new Date().toISOString(),
    };
  }
}
