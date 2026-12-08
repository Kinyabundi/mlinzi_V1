/**
 * Publishes the Mlinzi agent fleet on ENS (Sepolia, ENSv2) as records-only
 * subnames of ENS_TEAM_NAME, written by the delegated manager key:
 *
 *   treasury.<team>  guardian.<team>  data.<team>
 *
 * Per agent:
 *  - ENSIP-26  agent-context (JSON), agent-endpoint[a2a|web]
 *  - ENSIP-28  accounts[296] = the agent's Hedera EVM address, plus
 *              accounts[296][addr] = consent signed by the agent's own key
 *  - ENSIP-31  payment-preference (ERC-7930: Hedera testnet USDC / HBAR)
 *  - ENSIP-11  address for coin type 0x80000000|296 (Hedera testnet EVM)
 *  - ENSv2 EAC: the agent's address may update agent-context itself
 *
 * Safe to re-run (records are overwritten). Re-run after deploying so the
 * endpoints point at public URLs.
 *
 *   pnpm ens:setup            # write records
 *   pnpm ens:setup --check    # read back and verify only
 */
import {
  createWalletClient,
  encodeFunctionData,
  http,
  parseAbi,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { namehash, normalize, packetToBytes } from "viem/ens";
import {
  accountProofKey,
  accountsKey,
  AGENT_CONTEXT,
  agentEndpointKey,
  createEnsClient,
  consentTypedData,
  encodeAccounts,
  encodeProof,
  entityToEvmAddress,
  erc7930,
  evmCoinType,
  HEDERA_TESTNET_CHAIN_ID,
  PAYMENT_PREFERENCE,
  readAgentProfile,
  verifyAgentAccount,
  type AgentContext,
  type AgentProtocol,
} from "@mlinzi/ens";
import { loadConfig, loadDotEnv } from "@mlinzi/shared";
import { z } from "zod";
import { hasFlag } from "./lib/env-file";

const schema = z.object({
  ENS_TEAM_NAME: z.string().regex(/\.eth$/),
  ENS_MANAGER_PRIVATE_KEY: z.string().regex(/^0x[0-9a-f]{64}$/i),
  SEPOLIA_RPC_URL: z.url(),
  /** Optional ENS Universal Resolver override; blank = viem's default. */
  ENS_UNIVERSAL_RESOLVER: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined)
    .pipe(z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional()),
  USDC_TOKEN_ID: z.string(),
  TREASURY_HOT_ACCOUNT_ID: z.string(),
  TREASURY_HOT_PRIVATE_KEY: z.string(),
  GUARDIAN_ACCOUNT_ID: z.string(),
  GUARDIAN_PRIVATE_KEY: z.string(),
  DATA_AGENT_ACCOUNT_ID: z.string(),
  DATA_AGENT_PRIVATE_KEY: z.string(),
  GUARDIAN_URL: z.url(),
  DATA_AGENT_URL: z.url(),
  TREASURY_AGENT_URL: z.url().optional(),
});

const resolverAbi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function multicall(bytes[] data) returns (bytes[])",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)",
]);

const ONE_YEAR = 365 * 24 * 60 * 60;
const dns = (name: string) => `0x${Buffer.from(packetToBytes(name)).toString("hex")}` as Hex;
const asHex = (k: string) => (k.startsWith("0x") ? k : `0x${k}`) as Hex;

interface AgentSpec {
  label: string;
  accountId: string;
  privateKey: Hex;
  context: Omit<AgentContext, "operator" | "hedera">;
  endpoints: Partial<Record<AgentProtocol, string>>;
  /** ERC-7930 entries, most preferred first; empty = no payment-preference record. */
  payments: Hex[];
}

async function main(): Promise<void> {
  loadDotEnv(__dirname);
  const c = loadConfig(schema);
  const team = normalize(c.ENS_TEAM_NAME);
  const pub = createEnsClient(c.SEPOLIA_RPC_URL, c.ENS_UNIVERSAL_RESOLVER as Hex | undefined);
  const manager = privateKeyToAccount(c.ENS_MANAGER_PRIVATE_KEY as Hex);
  const wallet = createWalletClient({ account: manager, chain: sepolia, transport: http(c.SEPOLIA_RPC_URL) });

  const usdc = erc7930(HEDERA_TESTNET_CHAIN_ID, entityToEvmAddress(c.USDC_TOKEN_ID));
  const hbar = erc7930(HEDERA_TESTNET_CHAIN_ID, null);
  const agents: AgentSpec[] = [
    {
      label: "treasury",
      accountId: c.TREASURY_HOT_ACCOUNT_ID,
      privateKey: asHex(c.TREASURY_HOT_PRIVATE_KEY),
      context: {
        name: "Mlinzi Treasury Agent",
        role: "treasury",
        description:
          "Claude-powered treasury agent. Buys data over x402, proposes one move at a time, and never decides: every move is reviewed by guardian." +
          team,
      },
      endpoints: c.TREASURY_AGENT_URL ? { web: c.TREASURY_AGENT_URL } : {},
      payments: [usdc, hbar],
    },
    {
      label: "guardian",
      accountId: c.GUARDIAN_ACCOUNT_ID,
      privateKey: asHex(c.GUARDIAN_PRIVATE_KEY),
      context: {
        name: "Mlinzi Guardian",
        role: "guardian",
        description:
          "Reviews treasury proposals over A2A (skill review_proposal) against fixed policy: ALLOW, ESCALATE to a human co-sign, or REJECT. Every decision is logged to Hedera Consensus Service.",
      },
      endpoints: { a2a: new URL("/.well-known/agent-card.json", c.GUARDIAN_URL).toString() },
      payments: [],
    },
    {
      label: "data",
      accountId: c.DATA_AGENT_ACCOUNT_ID,
      privateKey: asHex(c.DATA_AGENT_PRIVATE_KEY),
      context: {
        name: "Mlinzi Data Agent",
        role: "data-vendor",
        description: "Sells an HBAR/USD price signal over x402 on Hedera testnet (0.01 HBAR per request, settled via Blocky402).",
      },
      endpoints: { web: new URL("/price/hbar-usd", c.DATA_AGENT_URL).toString() },
      payments: [hbar, usdc],
    },
  ];

  const resolver = await pub.getEnsResolver({ name: team });
  console.log(`${team} resolver ${resolver}, manager ${manager.address}`);

  if (!hasFlag("--check")) {
    const ROLES = (1n << 0n) | (1n << 4n) | (1n << 24n);
    if (!(await pub.readContract({ address: resolver, abi: resolverAbi, functionName: "hasRootRoles", args: [ROLES, manager.address] }))) {
      throw new Error("Manager lacks record roles — run the /ens-setup grant in the dashboard first");
    }

    for (const agent of agents) {
      const name = `${agent.label}.${team}`;
      const signer = privateKeyToAccount(agent.privateKey);
      const evm = signer.address.toLowerCase() as Hex;
      const expiresAt = BigInt(Math.floor(Date.now() / 1000) + ONE_YEAR);
      // ENSIP-28: the account itself consents to being listed by this name.
      const signature = await signer.signTypedData(
        consentTypedData({ node: namehash(name), accountChainId: HEDERA_TESTNET_CHAIN_ID, account: signer.address, expiresAt }),
      );
      const context: AgentContext = { ...agent.context, operator: team, hedera: { network: "testnet", accountId: agent.accountId } };

      const n = dns(name);
      const calls: Hex[] = [
        encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [n, AGENT_CONTEXT, JSON.stringify(context)] }),
        encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [n, "description", context.description] }),
        ...Object.entries(agent.endpoints).map(([p, url]) =>
          encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [n, agentEndpointKey(p as AgentProtocol), url] }),
        ),
        encodeFunctionData({ abi: resolverAbi, functionName: "setData", args: [n, accountsKey(HEDERA_TESTNET_CHAIN_ID), encodeAccounts([evm])] }),
        encodeFunctionData({
          abi: resolverAbi,
          functionName: "setData",
          args: [n, accountProofKey(HEDERA_TESTNET_CHAIN_ID, evm), encodeProof(expiresAt, signature)],
        }),
        encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [n, evmCoinType(HEDERA_TESTNET_CHAIN_ID), evm] }),
        ...(agent.payments.length
          ? [encodeFunctionData({ abi: resolverAbi, functionName: "setData", args: [n, PAYMENT_PREFERENCE, `0x${agent.payments.map((p) => p.slice(2)).join("")}` as Hex] })]
          : []),
      ];
      const { request } = await pub.simulateContract({ account: manager, address: resolver, abi: resolverAbi, functionName: "multicall", args: [calls] });
      const hash = await wallet.writeContract(request);
      await pub.waitForTransactionReceipt({ hash });
      console.log(`✓ ${name}: ${calls.length} records  https://sepolia.etherscan.io/tx/${hash}`);
    }

    // ENSv2 Enhanced Access Control: each agent may update agent-context itself.
    // (Key-scoped roles apply to every name on this resolver — see ENSv2 docs.)
    for (const agent of agents) {
      const who = privateKeyToAccount(agent.privateKey).address;
      const setter = encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: ["0x", AGENT_CONTEXT, ""] });
      try {
        const { request } = await pub.simulateContract({ account: manager, address: resolver, abi: resolverAbi, functionName: "grantSetterRoles", args: [setter, who] });
        const hash = await wallet.writeContract(request);
        await pub.waitForTransactionReceipt({ hash });
        console.log(`✓ ${agent.label}: may set ${AGENT_CONTEXT} (EAC)  https://sepolia.etherscan.io/tx/${hash}`);
      } catch (e) {
        console.log(`! ${agent.label}: EAC grant skipped — ${(e instanceof Error ? e.message : String(e)).split("\n")[0]}`);
      }
    }
  }

  // Read everything back through ENS, the way a verifier would.
  console.log("\nVerification (via the Universal Resolver):");
  for (const agent of agents) {
    const name = `${agent.label}.${team}`;
    const profile = await readAgentProfile(pub, name);
    const evm = privateKeyToAccount(agent.privateKey).address as Hex;
    const check = await verifyAgentAccount(pub, name, evm);
    console.log(
      `  ${name.padEnd(22)} context:${profile?.context ? "✓" : "✗"}  endpoints:${Object.keys(profile?.endpoints ?? {}).join(",") || "-"}  ` +
        `account:${check.ok ? "✓ consent valid" : `✗ ${check.reason}`}  pay:${profile?.paymentPreference?.length ?? 0}`,
    );
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message.split("\n")[0] : "Unknown error");
  process.exit(1);
});
