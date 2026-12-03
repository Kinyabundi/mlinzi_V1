/**
 * Creates the agent accounts on Hedera testnet, funded by the operator:
 * treasury hot, guardian and data agent. Each gets a fresh ECDSA key that is
 * written straight to .env (never printed), and is associated with testnet USDC.
 *
 * The vault is created by setup-vault-threshold-key.ts (Day 2), because its
 * 2-of-2 key needs the human approver's public key.
 *
 * Safe to re-run: accounts already in .env are skipped. Pass --force to replace.
 *
 *   pnpm accounts:create
 */
import {
  AccountCreateTransaction,
  Hbar,
  PrivateKey,
  Status,
  StatusError,
  TokenAssociateTransaction,
  TokenId,
  type AccountId,
  type Client,
} from "@hashgraph/sdk";
import { createTestnetClient, hashscanAccountUrl, privateKeyToEnv } from "@mlinzi/hedera";
import { loadConfig, loadDotEnv, operatorConfigSchema } from "@mlinzi/shared";
import { hasFlag, isSet, setEnvValues } from "./lib/env-file";

interface AgentSpec {
  label: string;
  idVar: string;
  keyVar: string;
  initialHbar: number;
}

const AGENTS: readonly AgentSpec[] = [
  { label: "treasury hot", idVar: "TREASURY_HOT_ACCOUNT_ID", keyVar: "TREASURY_HOT_PRIVATE_KEY", initialHbar: 25 },
  { label: "guardian", idVar: "GUARDIAN_ACCOUNT_ID", keyVar: "GUARDIAN_PRIVATE_KEY", initialHbar: 25 },
  { label: "data agent", idVar: "DATA_AGENT_ACCOUNT_ID", keyVar: "DATA_AGENT_PRIVATE_KEY", initialHbar: 10 },
];

async function createAccount(client: Client, spec: AgentSpec): Promise<{ accountId: AccountId; key: PrivateKey }> {
  const key = PrivateKey.generateECDSA();
  const response = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(new Hbar(spec.initialHbar))
    .setAccountMemo(`mlinzi ${spec.label}`)
    .execute(client);
  const { accountId } = await response.getReceipt(client);
  if (!accountId) throw new Error(`No account ID in receipt for ${spec.label}`);
  return { accountId, key };
}

async function associateToken(client: Client, accountId: AccountId, key: PrivateKey, tokenId: string): Promise<void> {
  try {
    const tx = new TokenAssociateTransaction()
      .setAccountId(accountId)
      .setTokenIds([TokenId.fromString(tokenId)])
      .freezeWith(client);
    const response = await (await tx.sign(key)).execute(client);
    await response.getReceipt(client);
  } catch (e) {
    if (e instanceof StatusError && e.status === Status.TokenAlreadyAssociatedToAccount) return;
    throw e;
  }
}

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  const config = loadConfig(operatorConfigSchema);
  const force = hasFlag("--force");
  const client = createTestnetClient({
    network: config.HEDERA_NETWORK,
    accountId: config.HEDERA_OPERATOR_ID,
    privateKey: config.HEDERA_OPERATOR_KEY,
  });

  try {
    for (const spec of AGENTS) {
      if (isSet(spec.idVar) && !force) {
        console.log(`- ${spec.label}: already exists (${process.env[spec.idVar]}), skipping`);
        continue;
      }
      const { accountId, key } = await createAccount(client, spec);
      // Persist immediately so a later failure can't lose the key.
      setEnvValues({ [spec.idVar]: accountId.toString(), [spec.keyVar]: privateKeyToEnv(key) });
      await associateToken(client, accountId, key, config.USDC_TOKEN_ID);
      console.log(`✓ ${spec.label}: ${accountId.toString()}  (USDC associated)  ${hashscanAccountUrl(accountId.toString())}`);
    }
    console.log("\nAccount IDs and keys written to .env. Keys were not printed.");
  } finally {
    client.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
