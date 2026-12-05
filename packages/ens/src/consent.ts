import { decodeAbiParameters, encodeAbiParameters, recoverTypedDataAddress, type Hex } from "viem";
import { SEPOLIA_CHAIN_ID } from "./encoding";

/** ENSIP-28 record keys. */
export const accountsKey = (chainId: number) => `accounts[${chainId}]`;
export const accountProofKey = (chainId: number, account: Hex) => `accounts[${chainId}][${account.toLowerCase()}]`;

/** Max proof lifetime per ENSIP-28: two years. */
export const MAX_CONSENT_SECONDS = 2 * 365 * 24 * 60 * 60;

/**
 * EIP-712 typed data an account signs to consent to being listed by a name
 * (ENSIP-28 "Consent"). Domain chainId is the chain the name's records live on.
 */
export function consentTypedData(args: { node: Hex; accountChainId: number; account: Hex; expiresAt: bigint; nameChainId?: number }) {
  return {
    domain: { name: "ENS Name Owned Accounts", version: "1", chainId: args.nameChainId ?? SEPOLIA_CHAIN_ID },
    types: {
      Consent: [
        { name: "node", type: "bytes32" },
        { name: "accountChainId", type: "uint256" },
        { name: "account", type: "address" },
        { name: "expiresAt", type: "uint256" },
      ],
    },
    primaryType: "Consent" as const,
    message: {
      node: args.node,
      accountChainId: BigInt(args.accountChainId),
      account: args.account,
      expiresAt: args.expiresAt,
    },
  };
}

/** `accounts[<chain>][<account>]` value: abi.encode(uint256 expiresAt, bytes signature). */
export const encodeProof = (expiresAt: bigint, signature: Hex): Hex =>
  encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]);

export function decodeProof(value: Hex): { expiresAt: bigint; signature: Hex } {
  const [expiresAt, signature] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], value);
  return { expiresAt, signature };
}

export type ConsentCheck = { ok: true; expiresAt: bigint } | { ok: false; reason: string };

/**
 * Verify an ENSIP-28 proof for an EOA: not expired, within two years, and the
 * signature recovers to the listed account. (Hedera ECDSA accounts are EOAs
 * whose EVM address is derived from the same secp256k1 key.)
 */
export async function verifyConsent(args: {
  node: Hex;
  accountChainId: number;
  account: Hex;
  proof: Hex;
  now?: Date;
  nameChainId?: number;
}): Promise<ConsentCheck> {
  let decoded: { expiresAt: bigint; signature: Hex };
  try {
    decoded = decodeProof(args.proof);
  } catch {
    return { ok: false, reason: "proof is not abi.encode(uint256, bytes)" };
  }
  const nowSec = BigInt(Math.floor((args.now ?? new Date()).getTime() / 1000));
  if (decoded.expiresAt === 0n) return { ok: false, reason: "proof has no expiry" };
  if (decoded.expiresAt <= nowSec) return { ok: false, reason: "consent has expired" };
  if (decoded.expiresAt > nowSec + BigInt(MAX_CONSENT_SECONDS)) return { ok: false, reason: "expiry more than two years ahead" };
  if (decoded.signature === "0x") return { ok: false, reason: "empty signature" };
  const signer = await recoverTypedDataAddress({
    ...consentTypedData({ ...args, expiresAt: decoded.expiresAt }),
    signature: decoded.signature,
  }).catch(() => null);
  if (!signer || signer.toLowerCase() !== args.account.toLowerCase()) {
    return { ok: false, reason: "consent signature was not made by the listed account" };
  }
  return { ok: true, expiresAt: decoded.expiresAt };
}
