import { PrivateKey } from "@hashgraph/sdk";
import { buildMoveTransaction, parsePublicKey, scheduleStatus, toSmallestUnit, type ScheduleInfo } from "./index";

describe("toSmallestUnit", () => {
  it.each([
    [1, 6, 1_000_000n],
    [12.5, 6, 12_500_000n],
    [0.000001, 6, 1n],
    [0.1 + 0.2, 6, 300_000n], // float noise is trimmed, not rounded up
    [25, 8, 2_500_000_000n],
  ])("%d with %d decimals → %s", (amount, decimals, expected) => {
    expect(toSmallestUnit(amount, decimals)).toBe(expected);
  });

  it("refuses more decimals than the token has", () => {
    expect(() => toSmallestUnit(0.0000001, 6)).toThrow(/decimal places/);
  });

  it("refuses non-positive amounts", () => {
    expect(() => toSmallestUnit(0, 6)).toThrow();
    expect(() => toSmallestUnit(-1, 6)).toThrow();
  });
});

describe("buildMoveTransaction", () => {
  const base = { from: "0.0.100", usdcTokenId: "0.0.429274", usdcDecimals: 6 };

  it("builds a balanced USDC transfer", () => {
    const tx = buildMoveTransaction({ ...base, proposal: { amount: 2, asset: "USDC", target: "0.0.200" } });
    const transfers = tx.tokenTransfers.get("0.0.429274");
    expect(transfers?.get("0.0.100")?.toString()).toBe("-2000000");
    expect(transfers?.get("0.0.200")?.toString()).toBe("2000000");
  });

  it("builds a balanced HBAR transfer", () => {
    const tx = buildMoveTransaction({ ...base, proposal: { amount: 3, asset: "HBAR", target: "0.0.200" } });
    expect(tx.hbarTransfers.get("0.0.100")?.toTinybars().toString()).toBe("-300000000");
    expect(tx.hbarTransfers.get("0.0.200")?.toTinybars().toString()).toBe("300000000");
  });
});

describe("scheduleStatus", () => {
  const info = (over: Partial<ScheduleInfo> = {}): ScheduleInfo => ({
    schedule_id: "0.0.1",
    consensus_timestamp: "1700000000.000000000",
    executed_timestamp: null,
    expiration_time: null,
    deleted: false,
    signatures: [],
    ...over,
  });
  const at = (s: number) => new Date(s * 1000);

  it("is PENDING within the default 30-minute lifetime", () => {
    expect(scheduleStatus(info(), at(1700000000 + 60))).toBe("PENDING");
  });
  it("is EXPIRED after it", () => {
    expect(scheduleStatus(info(), at(1700000000 + 31 * 60))).toBe("EXPIRED");
  });
  it("honours an explicit expiration time", () => {
    expect(scheduleStatus(info({ expiration_time: "1700000100.0" }), at(1700000200))).toBe("EXPIRED");
  });
  it("is EXECUTED once executed, even if late", () => {
    expect(scheduleStatus(info({ executed_timestamp: "1700000050.0" }), at(1800000000))).toBe("EXECUTED");
  });
  it("is DELETED when deleted", () => {
    expect(scheduleStatus(info({ deleted: true }), at(1700000001))).toBe("DELETED");
  });
});

describe("parsePublicKey", () => {
  it("parses raw compressed ECDSA hex", () => {
    const pub = PrivateKey.generateECDSA().publicKey;
    expect(parsePublicKey(pub.toStringRaw()).toStringRaw()).toBe(pub.toStringRaw());
  });
});

describe("mirrorTxId", () => {
  it("converts SDK transaction IDs to the mirror-node path form", () => {
    const { mirrorTxId } = jest.requireActual<typeof import("./mirror")>("./mirror");
    expect(mirrorTxId("0.0.7162784@1796478573.691076830")).toBe("0.0.7162784-1796478573-691076830");
  });
});
