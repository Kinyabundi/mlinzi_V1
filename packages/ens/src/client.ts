import { createPublicClient, http, type Hex, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

/**
 * Sepolia, optionally with a different ENS Universal Resolver. viem's default
 * is ENS's canonical proxy; when ENS repoints that proxy at a build that can't
 * see ENSv2 names, ENS_UNIVERSAL_RESOLVER sends every lookup to a working one.
 */
export function sepoliaChain(universalResolver?: Hex | null) {
  if (!universalResolver) return sepolia;
  return { ...sepolia, contracts: { ...sepolia.contracts, ensUniversalResolver: { address: universalResolver } } };
}

/** Read-only Sepolia client for ENS lookups. Holds no key. */
export function createEnsClient(rpcUrl: string, universalResolver?: Hex | null): PublicClient {
  return createPublicClient({ chain: sepoliaChain(universalResolver), transport: http(rpcUrl) }) as PublicClient;
}
