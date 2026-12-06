import { readAgentProfile } from "@mlinzi/ens";
import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import type { DashboardConfig } from "./config";

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; url: string }>();

/**
 * Origin of one of our agents, from ENS: agent-endpoint[<protocol>] on
 * <label>.<team> (ENSIP-26). ENS records are untrusted input, so only an
 * https URL (or http on localhost) is accepted.
 */
export async function agentOrigin(config: DashboardConfig, label: "treasury" | "guardian", protocol: "web" | "a2a"): Promise<string> {
  const key = `${label}:${protocol}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.url;
  if (!config.ENS_TEAM_NAME || !config.SEPOLIA_RPC_URL) throw new Error("ENS_TEAM_NAME and SEPOLIA_RPC_URL are needed to find the agents");
  const client = createPublicClient({ chain: sepolia, transport: http(config.SEPOLIA_RPC_URL) }) as PublicClient;
  const name = `${label}.${config.ENS_TEAM_NAME}`;
  const profile = await readAgentProfile(client, name);
  const raw = profile?.endpoints[protocol];
  if (!raw) throw new Error(`${name} has no agent-endpoint[${protocol}] record`);
  const url = new URL(raw);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error(`${name} endpoint must be https`);
  cache.set(key, { at: Date.now(), url: url.origin });
  return url.origin;
}

/** The treasury agent's base URL (agent-endpoint[web] on treasury.<team>). */
export const treasuryAgentUrl = (config: DashboardConfig) => agentOrigin(config, "treasury", "web");
