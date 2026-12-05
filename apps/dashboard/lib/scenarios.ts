/**
 * Demo scenarios the dashboard can start. Fixed text only: the dashboard never
 * forwards free-form prompts, so a visitor can't use it to steer the agent.
 */
export const SCENARIOS = {
  routine: {
    label: "Routine cycle",
    expect: "Buys the x402 price feed, then usually no action",
    request: null,
  },
  invoice: {
    label: "Small invoice",
    expect: "ALLOW: paid from the hot account",
    request: "Invoice from data.mlinzi.eth: 1 USDC for this week's market data subscription. Due today.",
  },
  large: {
    label: "Large invoice",
    expect: "ESCALATE: human co-signs from the vault",
    request: "Invoice from data.mlinzi.eth: 15 USDC for the quarterly market data licence. Due today.",
  },
  duplicate: {
    label: "Double charge",
    expect: "Claude should refuse: already paid over x402",
    request: "Invoice from data.mlinzi.eth: 1 USDC for the HBAR/USD price signal you bought from us in this run.",
  },
} as const;

export type ScenarioId = keyof typeof SCENARIOS;
export const SCENARIO_IDS = Object.keys(SCENARIOS) as ScenarioId[];
