import { Inject, Injectable, Logger } from "@nestjs/common";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { buildLogEntry, logDecision, type HederaClient } from "@mlinzi/hedera";
import { getHbarReceived, getHbarUsdRate, usdToTinybars } from "@mlinzi/hedera/mirror";
import type { TreasuryAgentConfig } from "@mlinzi/shared";
import { z } from "zod";
import { DiscoveryService, prefersAsset } from "../agent/discovery.service";
import { TREASURY_CONFIG } from "../config/config.module";
import { HEDERA_CLIENT } from "../infra/infra.module";

const SERVICE = "treasury-agent";
const HBAR = "0.0.0";
export const PRICE_PATH = "/price/hbar-usd";

/** The data agent's answer is external input: validate it. */
const PriceSignalSchema = z.object({
  pair: z.literal("HBAR/USD"),
  usdPerHbar: z.number().positive(),
  source: z.string(),
  validUntil: z.number(),
  at: z.string(),
});
export type PriceSignal = z.infer<typeof PriceSignalSchema>;

export type PricePurchase =
  | { ok: true; price: PriceSignal; paidTinybars: number | null; transaction: string | null; hcsSequenceNumber: number }
  | { ok: false; reason: string; hcsSequenceNumber: number | null };

/**
 * Buys the HBAR/USD price from the data agent over x402, paying from the hot
 * account. Client-side cap: payments are auto-signed only up to
 * X402_MAX_AUTO_PAY_USD (converted to tinybars at the network rate); anything
 * dearer is refused and logged. The facilitator pays the network fee.
 */
@Injectable()
export class PricePurchaseService {
  private readonly logger = new Logger(PricePurchaseService.name);

  constructor(
    @Inject(HEDERA_CLIENT) private readonly hedera: HederaClient,
    @Inject(TREASURY_CONFIG) private readonly config: TreasuryAgentConfig,
    private readonly discovery: DiscoveryService,
  ) {}

  async buyPrice(): Promise<PricePurchase> {
    let capTinybars = 0;
    let seller = this.config.DATA_AGENT_ACCOUNT_ID;
    try {
      // Endpoint, payee and accepted assets come from the seller's ENS name.
      const { data } = await this.discovery.fleet();
      if (!data.endpoint) throw new Error(`no price endpoint published for ${data.ens}`);
      if (data.paysIn && !prefersAsset(data, null)) throw new Error(`${data.ens} does not list HBAR in its payment preferences`);
      seller = data.accountId ?? seller;
      const url = data.endpoint;
      const rate = await getHbarUsdRate(this.config.HEDERA_MIRROR_NODE_URL);
      capTinybars = usdToTinybars(this.config.X402_MAX_AUTO_PAY_USD, rate.usdPerHbar);

      const signer = createClientHederaSigner(
        this.config.TREASURY_HOT_ACCOUNT_ID,
        PrivateKey.fromStringECDSA(this.config.TREASURY_HOT_PRIVATE_KEY.replace(/^0x/i, "")),
        { network: "hedera:testnet" },
      );
      const client = new x402Client()
        .register("hedera:*", new ExactHederaScheme(signer))
        .setSpendControls({
          // HBAR must be opted into explicitly; capped at the USD limit.
          allowedAssets: [{ network: "hedera:testnet", asset: HBAR, maxAmountPerPayment: String(capTinybars) }],
        });
      const response = await wrapFetchWithPayment(fetch, client)(url);
      if (!response.ok) throw new Error(`data agent answered ${response.status}`);

      const price = PriceSignalSchema.parse(await response.json());
      const settlement = this.readSettlement(client, response);
      if (settlement.amount === null && settlement.transaction) {
        // The facilitator's receipt carries no amount; read what the seller actually received on-chain.
        settlement.amount = await getHbarReceived(
          this.config.HEDERA_MIRROR_NODE_URL,
          settlement.transaction,
          seller,
        );
      }
      const logged = await logDecision(
        this.hedera,
        this.config.HCS_TOPIC_ID,
        buildLogEntry("EXECUTION", SERVICE, {
          event: "x402_price_purchase",
          seller,
          resource: PRICE_PATH,
          asset: "HBAR",
          paidTinybars: settlement.amount,
          capTinybars,
          transactionId: settlement.transaction,
          usdPerHbar: price.usdPerHbar,
        }),
      );
      this.logger.log(`bought HBAR/USD ${price.usdPerHbar} via x402 (tx ${settlement.transaction ?? "?"})`);
      return { ok: true, price, paidTinybars: settlement.amount, transaction: settlement.transaction, hcsSequenceNumber: logged.sequenceNumber };
    } catch (e) {
      const reason = e instanceof Error ? e.message.slice(0, 300) : "unknown error";
      this.logger.warn(`price purchase refused/failed: ${reason}`);
      const logged = await logDecision(
        this.hedera,
        this.config.HCS_TOPIC_ID,
        buildLogEntry("EXECUTION", SERVICE, {
          event: "x402_payment_refused",
          seller,
          resource: PRICE_PATH,
          capTinybars,
          reason,
        }),
      ).catch(() => null);
      return { ok: false, reason, hcsSequenceNumber: logged?.sequenceNumber ?? null };
    }
  }

  private readSettlement(client: x402Client, response: Response): { transaction: string | null; amount: number | null } {
    try {
      const settle = new x402HTTPClient(client).getPaymentSettleResponse((name) => response.headers.get(name));
      const amount = Number(settle.amount);
      return { transaction: settle.transaction || null, amount: Number.isFinite(amount) ? amount : null };
    } catch {
      return { transaction: null, amount: null };
    }
  }
}
