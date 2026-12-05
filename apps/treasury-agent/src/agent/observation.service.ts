import { Inject, Injectable } from "@nestjs/common";
import { AgentMode, coreAccountQueryPlugin, coreTokenQueryPlugin, type Context, type Tool } from "hedera-agent-kit";
import type { HederaClient } from "@mlinzi/hedera";
import type { TreasuryAgentConfig } from "@mlinzi/shared";
import { z } from "zod";
import { TREASURY_CONFIG } from "../config/config.module";
import { HEDERA_CLIENT } from "../infra/infra.module";

/**
 * Agent Kit's tool types reference its own pinned copy of @hashgraph/sdk
 * (2.80); ours is 2.81. The client is wire-compatible (verified against
 * testnet), so we cast at this one boundary.
 */
type AgentKitClient = Parameters<Tool["execute"]>[0];

const HbarBalanceRaw = z.object({ hbarBalance: z.coerce.number() });
const TokenBalancesRaw = z.object({
  tokenBalances: z.object({
    tokens: z.array(z.object({ token_id: z.string(), balance: z.number(), decimals: z.number() })),
  }),
});

export interface AccountSnapshot {
  label: string;
  accountId: string;
  hbar: number;
  usdc: number;
}

export interface Observation {
  at: Date;
  accounts: AccountSnapshot[];
  /** Agent Kit's human-readable summaries, handed to the LLM as-is. */
  summaries: string[];
}

/** What the agent sees before it proposes: balances via Hedera Agent Kit's query tools. */
@Injectable()
export class ObservationService {
  private readonly tools: Map<string, Tool>;
  private readonly context: Context;

  constructor(
    @Inject(HEDERA_CLIENT) private readonly hedera: HederaClient,
    @Inject(TREASURY_CONFIG) private readonly config: TreasuryAgentConfig,
  ) {
    this.context = { accountId: config.TREASURY_HOT_ACCOUNT_ID, mode: AgentMode.AUTONOMOUS };
    const tools = [...coreAccountQueryPlugin.tools(this.context), ...coreTokenQueryPlugin.tools(this.context)];
    this.tools = new Map(tools.map((t) => [t.method, t]));
  }

  async observe(): Promise<Observation> {
    const targets = [
      { label: "treasury hot account (you spend from here)", accountId: this.config.TREASURY_HOT_ACCOUNT_ID },
      { label: "vault (2-of-2, needs a human co-sign)", accountId: this.config.VAULT_ACCOUNT_ID },
    ];
    const summaries: string[] = [];
    const accounts: AccountSnapshot[] = [];
    for (const t of targets) {
      const hbar = await this.run("get_hbar_balance_query_tool", t.accountId);
      const tokens = await this.run("get_account_token_balances_query_tool", t.accountId);
      const usdc = TokenBalancesRaw.parse(tokens.raw).tokenBalances.tokens.find(
        (x) => x.token_id === this.config.USDC_TOKEN_ID,
      );
      accounts.push({
        label: t.label,
        accountId: t.accountId,
        hbar: HbarBalanceRaw.parse(hbar.raw).hbarBalance,
        usdc: usdc ? usdc.balance / 10 ** usdc.decimals : 0,
      });
      summaries.push(`${t.label}: ${hbar.humanMessage}`, tokens.humanMessage.trim());
    }
    return { at: new Date(), accounts, summaries };
  }

  private async run(method: string, accountId: string): Promise<{ raw: unknown; humanMessage: string }> {
    const tool = this.tools.get(method);
    if (!tool) throw new Error(`Agent Kit tool ${method} not available`);
    const result: unknown = await tool.execute(this.hedera as unknown as AgentKitClient, this.context, { accountId });
    return z.object({ raw: z.unknown(), humanMessage: z.string() }).parse(result);
  }
}
