import { readAgentProfile } from "@mlinzi/ens";
import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import type { DashboardConfig } from "./config";

const TTL_MS = 5 * 60_000;
let cached: { at: number; url: string } | undefined;

/**
 * The treasury agent's base URL, from ENS: agent-endpoint[web] on
 * treasury.<team> (ENSIP-26). ENS records are untrusted input, so only an
 * https URL (or http on localhost) is accepted.
 */
export async function treasuryAgentUrl(config: DashboardConfig): Promise<string> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.url;
  if (!config.ENS_TEAM_NAME || !config.SEPOLIA_RPC_URL) throw new Error("ENS_TEAM_NAME and SEPOLIA_RPC_URL are needed to find the agent");
  const client = createPublicClient({ chain: sepolia, transport: http(config.SEPOLIA_RPC_URL) }) as PublicClient;
  const name = `treasury.${config.ENS_TEAM_NAME}`;
  const profile = await readAgentProfile(client, name);
  const raw = profile?.endpoints.web;
  if (!raw) throw new Error(`${name} has no agent-endpoint[web] record`);
  const url = new URL(raw);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error(`${name} endpoint must be https`);
  cached = { at: Date.now(), url: url.origin };
  return cached.url;
}
