import { concatHex, encodeAbiParameters, decodeAbiParameters, numberToHex, size, type Hex } from "viem";

/** Hedera testnet's EVM chain ID (mainnet is 295). */
export const HEDERA_TESTNET_CHAIN_ID = 296;
/** The chain the ENS records live on. */
export const SEPOLIA_CHAIN_ID = 11155111;

/** ENSIP-11 coin type for an EVM chain: 0x80000000 | chainId. */
export const evmCoinType = (chainId: number) => BigInt((0x80000000 | chainId) >>> 0);

/** Hedera entity "0.0.429274" → its long-zero EVM address (how HTS tokens appear to the EVM). */
export function entityToEvmAddress(entityId: string): Hex {
  const m = /^0\.0\.(\d+)$/.exec(entityId);
  if (!m?.[1]) throw new Error(`not a Hedera entity ID: ${entityId}`);
  return `0x${BigInt(m[1]).toString(16).padStart(40, "0")}` as Hex;
}

/** Minimal big-endian bytes for a chain reference (ERC-7930 EVM chain reference). */
function chainRefBytes(chainId: number): Hex {
  const hex = chainId.toString(16);
  return `0x${hex.length % 2 ? `0${hex}` : hex}` as Hex;
}

/**
 * ERC-7930 interoperable address, v1, EVM (eip155) chain type:
 * version 0x0001 | chainType 0x0000 | chainRefLen | chainRef | addrLen | addr.
 * Pass `address: null` for the chain's native asset (zero-length target).
 */
export function erc7930(chainId: number, address: Hex | null): Hex {
  const ref = chainRefBytes(chainId);
  const addr = address ?? "0x";
  return concatHex([
    "0x0001",
    "0x0000",
    numberToHex(size(ref), { size: 1 }),
    ref,
    numberToHex(address ? size(addr) : 0, { size: 1 }),
    addr,
  ]);
}

export interface Erc7930Entry {
  chainId: number;
  /** null = the chain's native asset. */
  address: Hex | null;
}

/** Parse concatenated ERC-7930 entries (ENSIP-31). Throws on any malformed entry, as the spec requires ignoring the record. */
export function decodeErc7930List(value: Hex): Erc7930Entry[] {
  const bytes = value.slice(2);
  const out: Erc7930Entry[] = [];
  let i = 0;
  const take = (n: number) => {
    if (i + n * 2 > bytes.length) throw new Error("truncated ERC-7930 entry");
    const s = bytes.slice(i, i + n * 2);
    i += n * 2;
    return s;
  };
  while (i < bytes.length) {
    if (take(2) !== "0001") throw new Error("unsupported ERC-7930 version");
    if (take(2) !== "0000") throw new Error("unsupported ERC-7930 chain type");
    const refLen = parseInt(take(1), 16);
    const chainId = parseInt(take(refLen) || "0", 16);
    const addrLen = parseInt(take(1), 16);
    const addr = take(addrLen);
    out.push({ chainId, address: addrLen ? (`0x${addr}` as Hex) : null });
  }
  return out;
}

/** ENSIP-28 `accounts[<chain>]` value: abi.encode(address, ...). */
export const encodeAccounts = (accounts: readonly Hex[]): Hex =>
  encodeAbiParameters(
    accounts.map(() => ({ type: "address" })),
    accounts,
  );

export function decodeAccounts(value: Hex): Hex[] {
  const words = (value.length - 2) / 64;
  if (!Number.isInteger(words)) throw new Error("accounts value is not whole 32-byte words");
  return decodeAbiParameters(
    Array.from({ length: words }, () => ({ type: "address" })),
    value,
  ).map((a) => (a as Hex).toLowerCase() as Hex);
}
