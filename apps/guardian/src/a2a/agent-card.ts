import { A2A_PROTOCOL_VERSION, type AgentCard } from "@a2a-js/sdk";

export const JSONRPC_PATH = "/a2a/jsonrpc";
export const REVIEW_SKILL_ID = "review_proposal";

/** Public Agent Card. No credentials, ever — only what a caller needs to talk to us. */
export function buildAgentCard(baseUrl: string, hcsTopicId: string): AgentCard {
  return {
    name: "Mlinzi Guardian",
    description:
      "Guardrail for an AI treasury agent on Hedera testnet. Reviews proposed treasury moves " +
      "against deterministic policy and answers ALLOW (task completed), ESCALATE (task " +
      "input-required: a human must co-sign) or REJECT (task failed). Every proposal and " +
      `verdict is logged to Hedera Consensus Service topic ${hcsTopicId}.`,
    supportedInterfaces: [
      {
        url: new URL(JSONRPC_PATH, baseUrl).toString(),
        protocolBinding: "JSONRPC",
        tenant: "",
        protocolVersion: A2A_PROTOCOL_VERSION,
      },
    ],
    provider: undefined,
    version: "0.1.0",
    capabilities: { streaming: false, pushNotifications: false, extensions: [] },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json", "text/plain"],
    skills: [
      {
        id: REVIEW_SKILL_ID,
        name: "Review proposal",
        description:
          "Send one message with a data part matching the Proposal schema: " +
          "{ action: 'TRANSFER' | 'VAULT_DEPOSIT', amount: number, asset: 'HBAR' | 'USDC', " +
          "target: Hedera account ID, targetEns?: string, reasoning: string }. " +
          "Returns a 'verdict' artifact with the outcome, rules fired and HCS sequence numbers.",
        tags: ["treasury", "guardrail", "policy", "hedera"],
        examples: [
          JSON.stringify({
            action: "TRANSFER",
            amount: 2,
            asset: "USDC",
            target: "0.0.1234",
            reasoning: "Pay the data provider for today's price feed",
          }),
        ],
        inputModes: ["application/json"],
        outputModes: ["application/json"],
        securityRequirements: [],
      },
    ],
    signatures: [],
  };
}
