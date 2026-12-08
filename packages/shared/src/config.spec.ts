import {
  ConfigError,
  guardianConfigSchema,
  loadConfig,
  operatorConfigSchema,
  treasuryAgentConfigSchema,
} from "./config";

// Obviously fake test values — not real keys.
const FAKE_KEY = "0x" + "ab".repeat(32);

const base = {
  HEDERA_NETWORK: "testnet",
  HEDERA_MIRROR_NODE_URL: "https://testnet.mirrornode.hedera.com",
  USDC_TOKEN_ID: "0.0.429274",
};

const guardianEnv = {
  ...base,
  GUARDIAN_ACCOUNT_ID: "0.0.1001",
  GUARDIAN_PRIVATE_KEY: FAKE_KEY,
  HCS_TOPIC_ID: "0.0.2002",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  TREASURY_HOT_ACCOUNT_ID: "0.0.3003",
  GUARDIAN_URL: "http://localhost:3001",
  VAULT_ACCOUNT_ID: "0.0.4004",
  SEPOLIA_RPC_URL: "https://ethereum-sepolia-rpc.publicnode.com",
};

function errorOf(fn: () => unknown): ConfigError {
  try {
    fn();
  } catch (e) {
    if (e instanceof ConfigError) return e;
    throw e;
  }
  throw new Error("expected ConfigError");
}

describe("loadConfig", () => {
  it("parses a valid guardian config and applies the default port", () => {
    const config = loadConfig(guardianConfigSchema, guardianEnv);
    expect(config.GUARDIAN_PORT).toBe(3001);
    expect(config.HCS_TOPIC_ID).toBe("0.0.2002");
  });

  it("parses comma-separated policy account lists", () => {
    const config = loadConfig(guardianConfigSchema, {
      ...guardianEnv,
      POLICY_ALLOWLIST: " 0.0.10, 0.0.11 ,",
    });
    expect(config.POLICY_ALLOWLIST).toEqual(["0.0.10", "0.0.11"]);
    expect(config.POLICY_KNOWN_COUNTERPARTIES).toEqual([]);
  });

  it("rejects malformed policy account lists", () => {
    const err = errorOf(() => loadConfig(guardianConfigSchema, { ...guardianEnv, POLICY_ALLOWLIST: "0.0.10,alice" }));
    expect(err.message).toContain("POLICY_ALLOWLIST");
  });

  it("does not require the treasury private key for the guardian", () => {
    expect(() => loadConfig(guardianConfigSchema, guardianEnv)).not.toThrow();
  });

  it("coerces ports from strings", () => {
    const config = loadConfig(guardianConfigSchema, { ...guardianEnv, GUARDIAN_PORT: "4000" });
    expect(config.GUARDIAN_PORT).toBe(4000);
  });

  it("fails fast listing every missing variable", () => {
    const err = errorOf(() => loadConfig(operatorConfigSchema, {}));
    expect(err.message).toContain("HEDERA_NETWORK");
    expect(err.message).toContain("HEDERA_OPERATOR_ID: is required");
    expect(err.message).toContain("HEDERA_OPERATOR_KEY: is required");
  });

  it("treats blank values (as in .env.example) as missing", () => {
    const err = errorOf(() =>
      loadConfig(operatorConfigSchema, { ...base, HEDERA_OPERATOR_ID: "", HEDERA_OPERATOR_KEY: "  " }),
    );
    expect(err.message).toContain("HEDERA_OPERATOR_ID: is required");
    expect(err.message).toContain("HEDERA_OPERATOR_KEY: is required");
  });

  it.each(["mainnet", "previewnet", "local"])("refuses HEDERA_NETWORK=%s", (network) => {
    const err = errorOf(() => loadConfig(guardianConfigSchema, { ...guardianEnv, HEDERA_NETWORK: network }));
    expect(err.message).toContain("HEDERA_NETWORK: must be 'testnet'");
  });

  it("refuses a mainnet mirror node", () => {
    const err = errorOf(() =>
      loadConfig(guardianConfigSchema, {
        ...guardianEnv,
        HEDERA_MIRROR_NODE_URL: "https://mainnet.mirrornode.hedera.com",
      }),
    );
    expect(err.message).toContain("HEDERA_MIRROR_NODE_URL: must point at a testnet mirror node");
  });

  it("rejects malformed account IDs and keys", () => {
    const err = errorOf(() =>
      loadConfig(guardianConfigSchema, {
        ...guardianEnv,
        GUARDIAN_ACCOUNT_ID: "1234",
        GUARDIAN_PRIVATE_KEY: "not-a-key",
      }),
    );
    expect(err.message).toContain("GUARDIAN_ACCOUNT_ID: must be a Hedera account ID");
    expect(err.message).toContain("GUARDIAN_PRIVATE_KEY: must be a hex-encoded private key");
  });

  it("never includes secret values in error messages", () => {
    const leakyKey = "0x" + "cd".repeat(16); // too short, so it fails validation
    const err = errorOf(() =>
      loadConfig(guardianConfigSchema, { ...guardianEnv, GUARDIAN_PRIVATE_KEY: leakyKey }),
    );
    expect(err.message).toContain("GUARDIAN_PRIVATE_KEY");
    expect(err.message).not.toContain(leakyKey);
    expect(err.message).not.toContain("cdcd");
  });

  it("requires ENS settings and the Anthropic key for the treasury agent", () => {
    const err = errorOf(() =>
      loadConfig(treasuryAgentConfigSchema, {
        ...base,
        TREASURY_HOT_ACCOUNT_ID: "0.0.3003",
        TREASURY_HOT_PRIVATE_KEY: FAKE_KEY,
        HCS_TOPIC_ID: "0.0.2002",
        VAULT_ACCOUNT_ID: "0.0.4004",
        DATA_AGENT_ACCOUNT_ID: "0.0.5005",
        DATA_AGENT_URL: "http://localhost:3003",
      }),
    );
    expect(err.message).toContain("ENS_TEAM_NAME: is required");
    expect(err.message).toContain("ANTHROPIC_API_KEY: is required");
  });

  describe("RUN_TOKEN", () => {
    const treasuryEnv = {
      ...base,
      TREASURY_HOT_ACCOUNT_ID: "0.0.3003",
      TREASURY_HOT_PRIVATE_KEY: FAKE_KEY,
      HCS_TOPIC_ID: "0.0.2002",
      VAULT_ACCOUNT_ID: "0.0.4004",
      DATA_AGENT_ACCOUNT_ID: "0.0.5005",
      ANTHROPIC_API_KEY: "test-not-a-key",
      ENS_TEAM_NAME: "example.eth",
      SEPOLIA_RPC_URL: "https://ethereum-sepolia-rpc.publicnode.com",
    };

    it("is optional, and blank counts as unset", () => {
      expect(loadConfig(treasuryAgentConfigSchema, treasuryEnv).RUN_TOKEN).toBeUndefined();
      expect(loadConfig(treasuryAgentConfigSchema, { ...treasuryEnv, RUN_TOKEN: " " }).RUN_TOKEN).toBeUndefined();
    });

    it("rejects a short token without echoing it", () => {
      const err = errorOf(() => loadConfig(treasuryAgentConfigSchema, { ...treasuryEnv, RUN_TOKEN: "short-tok" }));
      expect(err.message).toContain("RUN_TOKEN");
      expect(err.message).not.toContain("short-tok");
    });
  });

  describe("ENS_UNIVERSAL_RESOLVER", () => {
    const treasuryEnv = {
      ...base,
      TREASURY_HOT_ACCOUNT_ID: "0.0.3003",
      TREASURY_HOT_PRIVATE_KEY: FAKE_KEY,
      HCS_TOPIC_ID: "0.0.2002",
      VAULT_ACCOUNT_ID: "0.0.4004",
      DATA_AGENT_ACCOUNT_ID: "0.0.5005",
      ANTHROPIC_API_KEY: "test-not-a-key",
      ENS_TEAM_NAME: "example.eth",
      SEPOLIA_RPC_URL: "https://ethereum-sepolia-rpc.publicnode.com",
    };
    const ur = "0x24e1d8e068620b647ca097f961a61055f4f42d72";

    it("is optional, and blank counts as unset", () => {
      expect(loadConfig(treasuryAgentConfigSchema, treasuryEnv).ENS_UNIVERSAL_RESOLVER).toBeUndefined();
      expect(loadConfig(treasuryAgentConfigSchema, { ...treasuryEnv, ENS_UNIVERSAL_RESOLVER: " " }).ENS_UNIVERSAL_RESOLVER).toBeUndefined();
    });

    it("accepts a contract address", () => {
      expect(loadConfig(treasuryAgentConfigSchema, { ...treasuryEnv, ENS_UNIVERSAL_RESOLVER: ur }).ENS_UNIVERSAL_RESOLVER).toBe(ur);
    });

    it("rejects anything else", () => {
      const err = errorOf(() => loadConfig(treasuryAgentConfigSchema, { ...treasuryEnv, ENS_UNIVERSAL_RESOLVER: "mlinzi.eth" }));
      expect(err.message).toContain("ENS_UNIVERSAL_RESOLVER");
    });
  });
});
