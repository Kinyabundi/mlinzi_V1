import { PrivateKey } from "@hashgraph/sdk";
import {
  buildLogEntry,
  createTestnetClient,
  encodeLogEntry,
  hashscanTransactionUrl,
  parseLogMessage,
  parsePrivateKey,
  privateKeyToEnv,
} from "./index";

describe("keys", () => {
  it("round-trips an ECDSA key through the .env format", () => {
    const key = PrivateKey.generateECDSA();
    const env = privateKeyToEnv(key);
    expect(env).toMatch(/^0x[0-9a-f]{64}$/);
    expect(parsePrivateKey(env).publicKey.toStringRaw()).toBe(key.publicKey.toStringRaw());
  });

  it("parses DER-encoded keys", () => {
    const key = PrivateKey.generateED25519();
    expect(parsePrivateKey(key.toStringDer()).publicKey.toStringRaw()).toBe(key.publicKey.toStringRaw());
  });

  it("does not leak the key in parse errors", () => {
    const bad = "0x" + "zz".repeat(32);
    expect(() => parsePrivateKey(bad)).toThrow(/Could not parse private key/);
    try {
      parsePrivateKey(bad);
    } catch (e) {
      expect(String(e)).not.toContain("zz");
    }
  });
});

describe("createTestnetClient", () => {
  it("refuses non-testnet networks", () => {
    const creds = { network: "mainnet", accountId: "0.0.2", privateKey: privateKeyToEnv(PrivateKey.generateECDSA()) };
    expect(() => createTestnetClient(creds as unknown as Parameters<typeof createTestnetClient>[0])).toThrow(
      /testnet-only/,
    );
  });

  it("sets the operator on a testnet client", () => {
    const client = createTestnetClient({
      network: "testnet",
      accountId: "0.0.1234",
      privateKey: privateKeyToEnv(PrivateKey.generateECDSA()),
    });
    expect(client.operatorAccountId?.toString()).toBe("0.0.1234");
    expect(client.ledgerId?.isTestnet()).toBe(true);
    client.close();
  });
});

describe("log entries", () => {
  const at = new Date("2026-12-03T12:00:00Z");

  it("encodes and parses back from a mirror-node style base64 message", () => {
    const entry = buildLogEntry("VERDICT", "guardian", { outcome: "ALLOW", seq: 5n }, at);
    const json = encodeLogEntry(entry);
    expect(JSON.parse(json)).toMatchObject({ v: 1, kind: "VERDICT", data: { seq: "5" } });
    const parsed = parseLogMessage(Buffer.from(json).toString("base64"));
    expect(parsed?.kind).toBe("VERDICT");
    expect(parsed?.at).toBe("2026-12-03T12:00:00.000Z");
  });

  it("returns null for messages that are not Mlinzi entries", () => {
    expect(parseLogMessage(Buffer.from("hello").toString("base64"))).toBeNull();
    expect(parseLogMessage(Buffer.from('{"v":2}').toString("base64"))).toBeNull();
  });
});

describe("hashscanTransactionUrl", () => {
  it("converts SDK transaction IDs to HashScan paths", () => {
    expect(hashscanTransactionUrl("0.0.123@1700000000.123456789")).toBe(
      "https://hashscan.io/testnet/transaction/0.0.123-1700000000-123456789",
    );
  });
});
