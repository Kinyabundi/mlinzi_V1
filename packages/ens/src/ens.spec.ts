import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { namehash } from "viem/ens";
import {
  consentTypedData,
  decodeAccounts,
  decodeErc7930List,
  encodeAccounts,
  encodeProof,
  entityToEvmAddress,
  erc7930,
  evmCoinType,
  verifyConsent,
} from "./index";

describe("ERC-7930 (ENSIP-31)", () => {
  it("matches the spec's USDC-on-Ethereum example", () => {
    expect(erc7930(1, "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBe(
      "0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    );
  });
  it("matches the spec's native-ETH example", () => {
    expect(erc7930(1, null)).toBe("0x00010000010100");
  });
  it("encodes Hedera testnet (chain 296) USDC and HBAR, and round-trips", () => {
    const usdc = entityToEvmAddress("0.0.429274");
    expect(usdc).toBe("0x0000000000000000000000000000000000068cda");
    const pref = `${erc7930(296, usdc)}${erc7930(296, null).slice(2)}` as `0x${string}`;
    expect(decodeErc7930List(pref)).toEqual([
      { chainId: 296, address: usdc },
      { chainId: 296, address: null },
    ]);
  });
  it("rejects malformed lists", () => {
    expect(() => decodeErc7930List("0x0002")).toThrow();
  });
  it("derives the ENSIP-11 coin type for an EVM chain", () => {
    expect(evmCoinType(296)).toBe(2147483944n);
  });
});

describe("ENSIP-28 consent", () => {
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  const node = namehash("treasury.mlinzi.eth");
  const now = new Date("2026-12-05T12:00:00Z");
  const expiresAt = BigInt(Math.floor(now.getTime() / 1000) + 365 * 86400);

  async function proof(signer = account, exp = expiresAt) {
    const signature = await signer.signTypedData(consentTypedData({ node, accountChainId: 296, account: account.address, expiresAt: exp }));
    return encodeProof(exp, signature);
  }

  it("verifies a consent signed by the listed account", async () => {
    expect(await verifyConsent({ node, accountChainId: 296, account: account.address, proof: await proof(), now })).toEqual({
      ok: true,
      expiresAt,
    });
  });
  it("rejects a consent signed by someone else", async () => {
    const other = privateKeyToAccount(generatePrivateKey());
    const r = await verifyConsent({ node, accountChainId: 296, account: account.address, proof: await proof(other), now });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/not made by the listed account/) });
  });
  it("rejects a consent for a different name", async () => {
    const r = await verifyConsent({ node: namehash("guardian.mlinzi.eth"), accountChainId: 296, account: account.address, proof: await proof(), now });
    expect(r.ok).toBe(false);
  });
  it("rejects expired and over-long consents", async () => {
    const past = BigInt(Math.floor(now.getTime() / 1000) - 1);
    const far = BigInt(Math.floor(now.getTime() / 1000) + 3 * 365 * 86400);
    expect((await verifyConsent({ node, accountChainId: 296, account: account.address, proof: await proof(account, past), now })).ok).toBe(false);
    expect((await verifyConsent({ node, accountChainId: 296, account: account.address, proof: await proof(account, far), now })).ok).toBe(false);
  });
  it("round-trips the accounts list", () => {
    expect(decodeAccounts(encodeAccounts([account.address]))).toEqual([account.address.toLowerCase()]);
  });
});
