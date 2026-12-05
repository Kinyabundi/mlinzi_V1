import { Inject, Injectable, Logger } from "@nestjs/common";
import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { HEDERA_TESTNET_CHAIN_ID, readAgentProfile, type Erc7930Entry } from "@mlinzi/ens";
import type { TreasuryAgentConfig } from "@mlinzi/shared";
import { TREASURY_CONFIG } from "../config/config.module";

export interface Peer {
  ens: string;
  accountId: string | null;
  endpoint: string | null;
  /** ENSIP-31 payment preferences, most preferred first. */
  paysIn: Erc7930Entry[] | null;
}

export interface Fleet {
  guardian: Peer;
  data: Peer;
  resolvedAt: number;
}

const TTL_MS = 5 * 60_000;

/** Is this asset among the peer's ENSIP-31 preferences? null address = native HBAR. */
export const prefersAsset = (peer: Peer, address: `0x${string}` | null) =>
  !!peer.paysIn?.some((e) => e.chainId === HEDERA_TESTNET_CHAIN_ID && (e.address?.toLowerCase() ?? null) === (address?.toLowerCase() ?? null));

/**
 * Finds the other agents by ENS name (<role>.ENS_TEAM_NAME): their endpoints
 * (ENSIP-26), Hedera accounts and payment preferences (ENSIP-31). ENS records
 * are untrusted input — the guardian independently verifies accounts (ENSIP-28)
 * before any payment. .env URLs are fallbacks only.
 */
@Injectable()
export class DiscoveryService {
  private readonly logger = new Logger(DiscoveryService.name);
  private readonly client: PublicClient;
  private cached?: Fleet;

  constructor(@Inject(TREASURY_CONFIG) private readonly config: TreasuryAgentConfig) {
    this.client = createPublicClient({ chain: sepolia, transport: http(config.SEPOLIA_RPC_URL) }) as PublicClient;
  }

  async fleet(): Promise<Fleet> {
    if (this.cached && Date.now() - this.cached.resolvedAt < TTL_MS) return this.cached;
    const team = this.config.ENS_TEAM_NAME;
    const [guardian, data] = await Promise.all([this.peer(`guardian.${team}`, "a2a"), this.peer(`data.${team}`, "web")]);
    const fleet: Fleet = {
      guardian: { ...guardian, endpoint: guardian.endpoint ?? (this.config.GUARDIAN_URL ? new URL("/.well-known/agent-card.json", this.config.GUARDIAN_URL).toString() : null) },
      data: { ...data, endpoint: data.endpoint ?? (this.config.DATA_AGENT_URL ? new URL("/price/hbar-usd", this.config.DATA_AGENT_URL).toString() : null) },
      resolvedAt: Date.now(),
    };
    this.logger.log(`discovered via ENS: guardian ${fleet.guardian.endpoint ?? "?"}, data ${fleet.data.endpoint ?? "?"} (${fleet.data.accountId ?? "?"})`);
    this.cached = fleet;
    return fleet;
  }

  private async peer(ens: string, protocol: "a2a" | "web"): Promise<Peer> {
    const profile = await readAgentProfile(this.client, ens).catch(() => null);
    if (!profile) this.logger.warn(`${ens} did not resolve; using fallbacks`);
    return {
      ens,
      accountId: profile?.context?.hedera.accountId ?? null,
      endpoint: profile?.endpoints[protocol] ?? null,
      paysIn: profile?.paymentPreference ?? null,
    };
  }
}
