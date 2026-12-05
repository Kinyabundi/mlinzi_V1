import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { paymentMiddleware } from "@x402/express";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import type { DataAgentConfig } from "@mlinzi/shared";
import { PRICE_ROUTE } from "./price/price.controller";

/** HBAR's asset id in x402's Hedera scheme. */
const HBAR = "0.0.0";

/**
 * x402 paywall for the price feed: requests without a valid payment get a 402
 * with payment requirements; paid requests are verified and settled through
 * the facilitator (Blocky402, which also pays the network fee), and the
 * payment lands in the data agent's own account.
 */
export function pricePaywall(config: DataAgentConfig) {
  const facilitator = new HTTPFacilitatorClient({ url: config.X402_FACILITATOR_URL });
  const server = new x402ResourceServer(facilitator).register("hedera:*", new ExactHederaScheme());
  return paymentMiddleware(
    {
      [`GET ${PRICE_ROUTE}`]: {
        accepts: {
          scheme: "exact",
          network: "hedera:testnet",
          payTo: config.DATA_AGENT_ACCOUNT_ID,
          price: { amount: String(config.X402_PRICE_TINYBARS), asset: HBAR },
        },
        description: "HBAR/USD price signal from the Hedera network exchange rate",
      },
    },
    server,
  );
}
