import { AccountId, Client, PrivateKey, PublicKey } from "@hashgraph/sdk";

export interface OperatorCredentials {
  /** Only "testnet" is accepted — Mlinzi refuses every other network. */
  network: "testnet";
  accountId: string;
  /** Hex private key: raw ECDSA (64 hex chars, optional 0x) or DER-encoded. */
  privateKey: string;
}

/**
 * Parse a private key from config. Raw 32-byte hex is treated as ECDSA
 * (secp256k1), which is what the portal and our scripts create; DER encodes
 * its own key type. Errors never include the key.
 */
export function parsePrivateKey(value: string): PrivateKey {
  const hex = value.trim().replace(/^0x/i, "");
  try {
    return hex.length === 64 ? PrivateKey.fromStringECDSA(hex) : PrivateKey.fromStringDer(hex);
  } catch {
    throw new Error("Could not parse private key (expected raw ECDSA hex or DER hex)");
  }
}

/** Parse a public key: raw compressed ECDSA hex (66 chars) or DER hex. */
export function parsePublicKey(value: string): PublicKey {
  const hex = value.trim().replace(/^0x/i, "");
  try {
    return hex.length === 66 ? PublicKey.fromStringECDSA(hex) : PublicKey.fromString(hex);
  } catch {
    throw new Error("Could not parse public key (expected compressed ECDSA hex or DER hex)");
  }
}

/** Raw hex with 0x prefix — the format stored in .env. */
export function privateKeyToEnv(key: PrivateKey): string {
  return `0x${key.toStringRaw()}`;
}

/** Testnet client with the given account as operator (payer and default signer). */
export function createTestnetClient(creds: OperatorCredentials): Client {
  if (creds.network !== "testnet") {
    throw new Error("Mlinzi is testnet-only");
  }
  const client = Client.forTestnet();
  client.setOperator(AccountId.fromString(creds.accountId), parsePrivateKey(creds.privateKey));
  return client;
}
