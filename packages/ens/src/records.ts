import { namehash, normalize, packetToBytes } from "viem/ens";
import { decodeFunctionResult, encodeFunctionData, parseAbi, toHex, type Hex, type PublicClient } from "viem";
import { z } from "zod";
import { accountProofKey, accountsKey, verifyConsent, type ConsentCheck } from "./consent";
import { decodeAccounts, decodeErc7930List, HEDERA_TESTNET_CHAIN_ID, type Erc7930Entry } from "./encoding";

/** ENSIP-26 */
export const AGENT_CONTEXT = "agent-context";
export const AGENT_PROTOCOLS = ["a2a", "mcp", "web"] as const;
export type AgentProtocol = (typeof AGENT_PROTOCOLS)[number];
export const agentEndpointKey = (protocol: AgentProtocol) => `agent-endpoint[${protocol}]`;
/** ENSIP-31 */
export const PAYMENT_PREFERENCE = "payment-preference";

/** What Mlinzi publishes in `agent-context` (ENSIP-26 allows any format; ours is JSON). */
export const AgentContextSchema = z.object({
  name: z.string(),
  role: z.string(),
  description: z.string(),
  operator: z.string(),
  hedera: z.object({ network: z.literal("testnet"), accountId: z.string().regex(/^0\.0\.\d+$/) }),
});
export type AgentContext = z.infer<typeof AgentContextSchema>;

const dataAbi = parseAbi(["function data(bytes32 node, string key) view returns (bytes)"]);
const universalResolverAbi = parseAbi(["function resolve(bytes name, bytes data) view returns (bytes, address)"]);

export interface AgentProfile {
  name: string;
  resolver: Hex;
  /** Parsed agent-context, or null if missing / not Mlinzi's format. Records are untrusted input. */
  context: AgentContext | null;
  endpoints: Partial<Record<AgentProtocol, string>>;
  /** ENSIP-28 accounts listed for Hedera testnet (chain 296), lowercase EVM addresses. */
  hederaAccounts: Hex[];
  paymentPreference: Erc7930Entry[] | null;
}

/** Records are untrusted input: anything that fails to parse counts as absent. */
function parseOrNull<T>(parse: () => T | null): T | null {
  try {
    return parse();
  } catch {
    return null;
  }
}

/**
 * ENSIP-24 data record, read through the Universal Resolver — the same path any
 * ENS client takes. Records-only ENSv2 subnames are served by the parent's
 * resolver via wildcard resolution, so a direct data(node) call doesn't work.
 */
async function readData(client: PublicClient, name: string, key: string): Promise<Hex | null> {
  const universalResolver = client.chain?.contracts?.ensUniversalResolver?.address;
  if (!universalResolver) throw new Error("client chain has no ENS Universal Resolver");
  const call = encodeFunctionData({ abi: dataAbi, functionName: "data", args: [namehash(name), key] });
  try {
    const [result] = await client.readContract({
      address: universalResolver,
      abi: universalResolverAbi,
      functionName: "resolve",
      args: [toHex(packetToBytes(name)), call],
    });
    const value = decodeFunctionResult({ abi: dataAbi, functionName: "data", data: result });
    return value && value !== "0x" ? value : null;
  } catch {
    return null;
  }
}

/** Everything an agent's ENS name says about it. */
export async function readAgentProfile(client: PublicClient, rawName: string): Promise<AgentProfile | null> {
  const name = normalize(rawName);
  const resolver = await client.getEnsResolver({ name }).catch(() => null);
  if (!resolver) return null;

  const text = (key: string) => client.getEnsText({ name, key }).catch(() => null);
  const [contextRaw, ...endpointValues] = await Promise.all([text(AGENT_CONTEXT), ...AGENT_PROTOCOLS.map((p) => text(agentEndpointKey(p)))]);

  const context = parseOrNull(() => {
    const parsed = AgentContextSchema.safeParse(contextRaw ? JSON.parse(contextRaw) : null);
    return parsed.success ? parsed.data : null;
  });
  const endpoints: AgentProfile["endpoints"] = {};
  AGENT_PROTOCOLS.forEach((p, i) => {
    const v = endpointValues[i];
    if (v && /^(https?|ipfs):\/\//.test(v)) endpoints[p] = v;
  });

  const accountsRaw = await readData(client, name, accountsKey(HEDERA_TESTNET_CHAIN_ID));
  const hederaAccounts = parseOrNull(() => (accountsRaw ? decodeAccounts(accountsRaw) : [])) ?? [];
  const prefRaw = await readData(client, name, PAYMENT_PREFERENCE);
  // ENSIP-31: a malformed entry invalidates the whole record.
  const paymentPreference: Erc7930Entry[] | null = parseOrNull(() => (prefRaw ? decodeErc7930List(prefRaw) : null));
  return { name, resolver, context, endpoints, hederaAccounts, paymentPreference };
}

export type AccountVerification = (ConsentCheck & { listed: true }) | { ok: false; listed: boolean; reason: string };

/**
 * Does `name` list `evmAddress` as a Hedera testnet account (ENSIP-28), with a
 * valid consent signed by that account? Both halves are required: the name
 * claims the account, and the account agrees.
 */
export async function verifyAgentAccount(
  client: PublicClient,
  rawName: string,
  evmAddress: Hex,
  now: Date = new Date(),
): Promise<AccountVerification> {
  const name = normalize(rawName);
  const profile = await readAgentProfile(client, name);
  if (!profile) return { ok: false, listed: false, reason: `${name} does not resolve` };
  const account = evmAddress.toLowerCase() as Hex;
  if (!profile.hederaAccounts.includes(account)) {
    return { ok: false, listed: false, reason: `${name} does not list ${account} as a Hedera account` };
  }
  const proof = await readData(client, name, accountProofKey(HEDERA_TESTNET_CHAIN_ID, account));
  if (!proof) return { ok: false, listed: true, reason: `${name} lists ${account} but has no signed consent` };
  const check = await verifyConsent({ node: namehash(name), accountChainId: HEDERA_TESTNET_CHAIN_ID, account, proof, now });
  return check.ok ? { ...check, listed: true } : { ...check, listed: true };
}
