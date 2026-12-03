/**
 * Creates the vault: an account whose key is a 2-of-2 threshold key
 * [treasury agent key, human approver key]. The agent can never move vault
 * funds alone; escalated moves are scheduled transactions both must sign.
 *
 *  - Created and funded with HBAR by the operator (creation needs no vault signature).
 *  - Unlimited auto-association, so USDC can arrive without the approver signing.
 *  - Added to POLICY_ALLOWLIST and POLICY_KNOWN_COUNTERPARTIES (deposits to our own vault).
 *  - Moves --fund-usdc (default 14) USDC from the hot account into the vault.
 *
 * Skips creation if VAULT_ACCOUNT_ID is set (--force to replace).
 *
 *   pnpm vault:setup [--fund-usdc 14]
 */
import { AccountCreateTransaction, Hbar, KeyList } from "@hashgraph/sdk";
import {
  buildMoveTransaction,
  createTestnetClient,
  getAccountBalances,
  getTokenDecimals,
  hashscanAccountUrl,
  hashscanTransactionUrl,
  parsePrivateKey,
  parsePublicKey,
  toSmallestUnit,
} from "@mlinzi/hedera";
import { hederaNetworkFields, loadConfig, loadDotEnv, operatorFields, treasuryAccountFields } from "@mlinzi/shared";
import { z } from "zod";
import { hasFlag, isSet, setEnvValues } from "./lib/env-file";

const VAULT_INITIAL_HBAR = 10;

const schema = z.object({
  ...hederaNetworkFields,
  ...operatorFields,
  ...treasuryAccountFields,
  APPROVER_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/),
  APPROVER_PUBLIC_KEY: z.string().min(1),
  POLICY_ALLOWLIST: z.string().default(""),
  POLICY_KNOWN_COUNTERPARTIES: z.string().default(""),
});

function argValue(flag: string, fallback: number): number {
  const i = process.argv.indexOf(flag);
  const raw = i >= 0 ? process.argv[i + 1] : undefined;
  const n = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} must be a non-negative number`);
  return n;
}

const addToList = (list: string, id: string) =>
  [...new Set([...list.split(",").map((s) => s.trim()).filter(Boolean), id])].join(",");

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  const config = loadConfig(schema);
  const fundUsdc = argValue("--fund-usdc", 14);

  const operator = createTestnetClient({
    network: config.HEDERA_NETWORK,
    accountId: config.HEDERA_OPERATOR_ID,
    privateKey: config.HEDERA_OPERATOR_KEY,
  });
  const treasury = createTestnetClient({
    network: config.HEDERA_NETWORK,
    accountId: config.TREASURY_HOT_ACCOUNT_ID,
    privateKey: config.TREASURY_HOT_PRIVATE_KEY,
  });

  try {
    let vaultId = process.env.VAULT_ACCOUNT_ID ?? "";
    if (isSet("VAULT_ACCOUNT_ID") && !hasFlag("--force")) {
      console.log(`- vault already exists (${vaultId}), skipping creation`);
    } else {
      const agentKey = parsePrivateKey(config.TREASURY_HOT_PRIVATE_KEY).publicKey;
      const approverKey = parsePublicKey(config.APPROVER_PUBLIC_KEY);
      const thresholdKey = new KeyList([agentKey, approverKey], 2);

      const response = await new AccountCreateTransaction()
        .setKeyWithoutAlias(thresholdKey)
        .setInitialBalance(new Hbar(VAULT_INITIAL_HBAR))
        .setMaxAutomaticTokenAssociations(-1)
        .setAccountMemo("mlinzi vault (2-of-2 agent+approver)")
        .execute(operator);
      const { accountId } = await response.getReceipt(operator);
      if (!accountId) throw new Error("No account ID in receipt");
      vaultId = accountId.toString();

      setEnvValues({
        VAULT_ACCOUNT_ID: vaultId,
        POLICY_ALLOWLIST: addToList(config.POLICY_ALLOWLIST, vaultId),
        POLICY_KNOWN_COUNTERPARTIES: addToList(config.POLICY_KNOWN_COUNTERPARTIES, vaultId),
      });
      console.log(`✓ vault created: ${vaultId}  key = 2-of-2 [agent, approver ${config.APPROVER_ACCOUNT_ID}]`);
      console.log(`  ${hashscanAccountUrl(vaultId)}`);
      console.log("  added to POLICY_ALLOWLIST and POLICY_KNOWN_COUNTERPARTIES");
    }

    if (fundUsdc > 0) {
      const decimals = await getTokenDecimals(config.HEDERA_MIRROR_NODE_URL, config.USDC_TOKEN_ID);
      const hot = await getAccountBalances(config.HEDERA_MIRROR_NODE_URL, config.TREASURY_HOT_ACCOUNT_ID);
      const available = BigInt(hot.tokens[config.USDC_TOKEN_ID] ?? 0);
      if (available < toSmallestUnit(fundUsdc, decimals)) {
        console.log(`! hot account has ${Number(available) / 10 ** decimals} USDC; not enough to move ${fundUsdc}. Skipping funding.`);
      } else {
        const tx = buildMoveTransaction({
          proposal: { amount: fundUsdc, asset: "USDC", target: vaultId },
          from: config.TREASURY_HOT_ACCOUNT_ID,
          usdcTokenId: config.USDC_TOKEN_ID,
          usdcDecimals: decimals,
        });
        const response = await tx.execute(treasury);
        await response.getReceipt(treasury);
        console.log(`✓ moved ${fundUsdc} USDC hot → vault  ${hashscanTransactionUrl(response.transactionId.toString())}`);
      }
    }
    console.log("\nVAULT_ACCOUNT_ID written to .env. Restart the guardian to pick it up.");
  } finally {
    operator.close();
    treasury.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
