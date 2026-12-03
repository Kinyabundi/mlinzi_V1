/**
 * Creates Mlinzi's HCS decision-log topic.
 *  - admin key: operator (can update or delete the topic)
 *  - submit key: 1-of-2 [guardian, treasury hot], so only Mlinzi services can write
 * Then writes a first SYSTEM entry, signed by the guardian, to prove logDecision works.
 *
 * Run after create-agent-accounts. Skips if HCS_TOPIC_ID is set; --force to replace.
 *
 *   pnpm topic:create
 */
import { KeyList, TopicCreateTransaction } from "@hashgraph/sdk";
import {
  buildLogEntry,
  createTestnetClient,
  hashscanTopicUrl,
  hashscanTransactionUrl,
  logDecision,
  parsePrivateKey,
} from "@mlinzi/hedera";
import { guardianAccountFields, hederaNetworkFields, loadConfig, loadDotEnv, operatorFields, treasuryAccountFields } from "@mlinzi/shared";
import { z } from "zod";
import { hasFlag, isSet, setEnvValues } from "./lib/env-file";

const TOPIC_MEMO = "Mlinzi decision log";

const schema = z.object({
  ...hederaNetworkFields,
  ...operatorFields,
  ...guardianAccountFields,
  ...treasuryAccountFields,
});

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  if (isSet("HCS_TOPIC_ID") && !hasFlag("--force")) {
    console.log(`HCS topic already exists: ${process.env.HCS_TOPIC_ID}  ${hashscanTopicUrl(process.env.HCS_TOPIC_ID ?? "")}`);
    console.log("Pass --force to create a new one.");
    return;
  }
  const config = loadConfig(schema);

  const operator = createTestnetClient({
    network: config.HEDERA_NETWORK,
    accountId: config.HEDERA_OPERATOR_ID,
    privateKey: config.HEDERA_OPERATOR_KEY,
  });
  const guardian = createTestnetClient({
    network: config.HEDERA_NETWORK,
    accountId: config.GUARDIAN_ACCOUNT_ID,
    privateKey: config.GUARDIAN_PRIVATE_KEY,
  });

  try {
    const submitKey = new KeyList(
      [
        parsePrivateKey(config.GUARDIAN_PRIVATE_KEY).publicKey,
        parsePrivateKey(config.TREASURY_HOT_PRIVATE_KEY).publicKey,
      ],
      1,
    );
    const response = await new TopicCreateTransaction()
      .setTopicMemo(TOPIC_MEMO)
      .setAdminKey(parsePrivateKey(config.HEDERA_OPERATOR_KEY).publicKey)
      .setSubmitKey(submitKey)
      .execute(operator);
    const { topicId } = await response.getReceipt(operator);
    if (!topicId) throw new Error("No topic ID in receipt");
    const id = topicId.toString();
    setEnvValues({ HCS_TOPIC_ID: id });
    console.log(`✓ HCS topic created: ${id}  ${hashscanTopicUrl(id)}`);

    const logged = await logDecision(
      guardian,
      id,
      buildLogEntry("SYSTEM", "scripts", { event: "topic_created", memo: TOPIC_MEMO }),
    );
    console.log(`✓ First entry written, sequence #${logged.sequenceNumber}  ${hashscanTransactionUrl(logged.transactionId)}`);
    console.log("\nHCS_TOPIC_ID written to .env. Add it to the README.");
  } finally {
    operator.close();
    guardian.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "Unknown error");
  process.exit(1);
});
