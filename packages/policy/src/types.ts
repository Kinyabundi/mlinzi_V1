import type { Asset, Proposal, VerdictOutcome } from "@mlinzi/shared";

export type { Asset, Proposal, VerdictOutcome };

export type RuleId =
  | "ens_identity"
  | "vault_deposit_target"
  | "per_tx_limit"
  | "daily_cap"
  | "allowlist"
  | "new_counterparty"
  | "velocity"
  | "unusual_amount";

/** Thresholds per asset, in whole units. "escalate" < "reject". */
export interface AssetLimits {
  perTxEscalateAbove: number;
  perTxRejectAbove: number;
  dailyEscalateAbove: number;
  dailyRejectAbove: number;
}

export interface PolicyConfig {
  limits: Record<Asset, AssetLimits>;
  /** Hedera account IDs the treasury may ever pay. Anything else is rejected. */
  allowlist: readonly string[];
  /** Counterparties trusted from day one (e.g. own vault, contracted data provider). */
  knownCounterparties: readonly string[];
  /**
   * The treasury's own vault account(s). A VAULT_DEPOSIT must target one of these;
   * deposits into them are consolidation into safer custody, not spending, so the
   * spending rules (limits, caps, velocity, outliers) don't apply to them.
   */
  vaultAccounts: readonly string[];
  /** If true, a TRANSFER without a verified target ENS name escalates to a human. */
  requireTargetEns: boolean;
  velocity: {
    windowMinutes: number;
    /** Proposals allowed inside the window before escalating. */
    maxTransactions: number;
  };
  unusualAmount: {
    /** Escalate when amount > multiplier × median of recent same-asset amounts. */
    multiplier: number;
    /** Minimum history needed before the rule applies. */
    minHistory: number;
  };
}

export interface PastMove {
  /** Only TRANSFERs are spending; deposits into the vault are excluded by the caller or the rules. */
  action?: Proposal["action"];
  amount: number;
  asset: Asset;
  target: string;
  at: Date;
}

/** Facts the caller looks up (db / mirror node). Policy itself never does I/O. */
/** Result of the guardian's ENS lookup for proposal.targetEns (ENSIP-28 account + consent). */
export interface EnsCheck {
  name: string;
  ok: boolean;
  reason: string;
}

export interface PolicyContext {
  now: Date;
  /** Present when the proposal named a targetEns and the guardian checked it. */
  ens?: EnsCheck;
  /** Already spent today for the proposal's asset. */
  spentToday: number;
  /** Earlier executed/approved moves, used for counterparty, velocity and outlier checks. */
  history: readonly PastMove[];
}

// A type alias (not an interface) so results are plain JSON values, storable as-is.
export type RuleResult = {
  rule: RuleId;
  outcome: VerdictOutcome;
  reason: string;
};

export interface PolicyDecision {
  outcome: VerdictOutcome;
  /** Rules that did not return ALLOW, most severe first. */
  rulesFired: RuleResult[];
}

export type Rule = (proposal: Proposal, config: PolicyConfig, context: PolicyContext) => RuleResult;
