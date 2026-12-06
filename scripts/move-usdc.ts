/**
 * Operator top-up: moves test USDC the data agent has earned back into the
 * treasury, so demo runs have money to spend.
 *
 *   pnpm usdc:move <amount> --to treasury   # data agent → treasury hot account
 *   pnpm usdc:move <amount> --to vault      # data agent → vault
 *
 * Signed with DATA_AGENT_PRIVATE_KEY from .env. This is an operator action,
 * not an agent move: it does not go through the guardian.
 */
import { AccountId, TokenId, TransferTransaction } from "@hashgraph/sdk";
import { createTestnetClient, getTokenDecimals, hashscanTransactionUrl } from "@mlinzi/hedera";
import { hederaNetworkFields, loadConfig, loadDotEnv } from "@mlinzi/shared";
import { z } from "zod";

const accountId = z.string().regex(/^0\.0\.\d+$/);
const schema = z.object({
  ...hederaNetworkFields,
  DATA_AGENT_ACCOUNT_ID: accountId,
  DATA_AGENT_PRIVATE_KEY: z.string().min(1),
  TREASURY_HOT_ACCOUNT_ID: accountId,
  VAULT_ACCOUNT_ID: accountId,
});

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  const config = loadConfig(schema);
  const amount = Number(process.argv[2]);
  const toIndex = process.argv.indexOf("--to");
  const to = toIndex >= 0 ? process.argv[toIndex + 1] : undefined;
  if (!Number.isFinite(amount) || amount <= 0 || (to !== "treasury" && to !== "vault")) {
    throw new Error("Usage: pnpm usdc:move <amount> --to treasury|vault");
  }
  const target = to === "treasury" ? config.TREASURY_HOT_ACCOUNT_ID : config.VAULT_ACCOUNT_ID;

  const decimals = await getTokenDecimals(config.HEDERA_MIRROR_NODE_URL, config.USDC_TOKEN_ID);
  const units = Math.round(amount * 10 ** decimals);
  const token = TokenId.fromString(config.USDC_TOKEN_ID);

  const client = createTestnetClient({
    network: config.HEDERA_NETWORK,
    accountId: config.DATA_AGENT_ACCOUNT_ID,
    privateKey: config.DATA_AGENT_PRIVATE_KEY,
  });
  try {
    const response = await new TransferTransaction()
      .addTokenTransfer(token, AccountId.fromString(config.DATA_AGENT_ACCOUNT_ID), -units)
      .addTokenTransfer(token, AccountId.fromString(target), units)
      .execute(client);
    const receipt = await response.getReceipt(client);
    const txId = response.transactionId.toString();
    console.log(`✓ ${amount} USDC: data agent ${config.DATA_AGENT_ACCOUNT_ID} → ${to} ${target} (${receipt.status.toString()})`);
    console.log(`  ${hashscanTransactionUrl(txId)}`);
  } finally {
    client.close();
  }
}

main().catch((e: unknown) => {
  console.error(`✗ ${e instanceof Error ? e.message : "unknown error"}`);
  process.exit(1);
});
