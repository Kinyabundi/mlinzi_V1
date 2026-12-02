# Mlinzi — Architecture

Mlinzi ("guardian" in Swahili) is a guardrail layer for an AI treasury agent on
Hedera testnet. An LLM-driven agent proposes treasury moves; a separate guardian
service decides, using deterministic policy, whether each move is allowed,
escalated to a human co-signer, or rejected. Every decision is written to the
Hedera Consensus Service (HCS) as a public, verifiable audit trail.

Built for ETHGlobal Agentic Markets (Start from Scratch track), targeting the
Hedera and ENS partner prizes.

## Core principle

**The LLM proposes; the policy decides.**

- The treasury agent's LLM never executes anything directly. It outputs one
  structured, zod-validated proposal with its reasoning.
- Verdicts come only from `packages/policy`: pure functions, no I/O, fully
  unit tested.
- The agent never holds enough keys to move vault funds alone. Large or
  unusual moves need a human co-signature through a Hedera scheduled
  transaction against a 2-of-2 threshold key.
- Nothing happens silently: every proposal, verdict and state change is logged
  to HCS.

## System overview

```text
                 ┌──────────────────────┐
                 │   data-agent (opt.)  │  price_signal over A2A + x402
                 └──────────▲───────────┘
                            │ x402 payment (Blocky402, hedera:testnet)
┌───────────────────────────┴───────────────┐
│ treasury-agent (NestJS)                   │
│  market/      buys prices via x402        │
│  agent/       Agent Kit + Claude →        │
│               structured Proposal         │
│  guardian-client/  A2A client             │
│  executor/    runs ALLOWed moves from     │
│               the hot account             │
└───────────────┬───────────────────────────┘
                │ A2A task: review_proposal
                ▼
┌───────────────────────────────────────────┐        ┌───────────────┐
│ guardian (NestJS, A2A server)             │───────▶│ ENS (Sepolia) │
│  a2a/       Agent Card, task states       │ resolve│ agent records │
│  review/    policy + ENS check → verdict  │        └───────────────┘
│  approvals/ ScheduleCreate + mirror poll  │
│  x402/      charge per review (stretch)   │
└──────┬───────────────────┬────────────────┘
       │                   │
       ▼                   ▼
┌─────────────┐   ┌────────────────────────────────────────┐
│ PostgreSQL  │   │ Hedera testnet                          │
│ (Prisma)    │   │  HCS topic   — decision audit trail     │
│ working     │   │  HTS / HBAR  — hot account, vault       │
│ state only  │   │  Scheduled tx — escalated co-signs      │
└─────────────┘   │  Mirror Node — reads, polling           │
                  └──────────────────▲─────────────────────┘
                                     │ read-only
                          ┌──────────┴──────────┐
                          │ dashboard (Next.js) │  ← human approver uses
                          │ feed, balances,     │    HashPack to co-sign
                          │ pending approvals   │
                          └─────────────────────┘
```

## Components

### apps/treasury-agent (NestJS)

| Module | Responsibility |
| --- | --- |
| `market/` | Buys price data from x402 endpoints on `hedera:testnet` via the Blocky402 facilitator. Client-side spend cap: auto-signs up to $1, refuses and logs above that. Saves each purchase. |
| `agent/` | Hedera Agent Kit + Claude (Anthropic SDK). Reads latest prices and balances, outputs exactly one `Proposal` (schema in `packages/shared`) with reasoning. Never executes. |
| `guardian-client/` | Sends the proposal to the guardian as an A2A task, follows task state, returns the final verdict. |
| `executor/` | On `ALLOW`, executes the move from the hot account (HTS transfer or vault deposit), then logs the transaction ID to HCS. |
| scheduler | Runs the agent loop every N minutes; manual trigger endpoint for the demo. |

### apps/guardian (NestJS, A2A server)

| Module | Responsibility |
| --- | --- |
| `a2a/` | Serves the Agent Card at `/.well-known/agent-card.json` and the `review_proposal` skill. Maps verdicts to A2A task states. |
| `review/` | Validates input with zod, runs the ENS check, calls `packages/policy`, persists, logs to HCS. |
| `approvals/` | On `ESCALATE`, creates a `ScheduleCreate` for the move on the vault account. Polls the mirror node; when the schedule executes, marks the approval `SIGNED` and completes the task. |
| `x402/` | Stretch: charge per review. |

### apps/data-agent (stretch)

Sells a `price_signal` over A2A using the x402 extension.

### apps/dashboard (Next.js, Tailwind, shadcn/ui)

Read-only. Shows the HCS decision feed (from the mirror node), current
balances, pending approvals with HashScan links, and each agent's ENS name.
No keys in the frontend.

### Shared packages

| Package | Contents |
| --- | --- |
| `packages/shared` | zod schemas, shared types (`Proposal`, `Verdict`, …), zod-validated config loader that fails fast and refuses non-testnet networks. |
| `packages/hedera` | Testnet client factory, `logDecision()` (writes JSON to the HCS topic, returns sequence number), mirror node helpers. |
| `packages/policy` | Pure policy functions + Jest tests. |
| `packages/ens` | viem resolver on Sepolia; reads agent text records and payment preferences. |
| `packages/db` | Prisma schema and client. |

## Decision flow

1. **Gather** — treasury-agent buys prices over x402 and reads balances from
   the mirror node.
2. **Propose** — the LLM returns a `Proposal`: action, amount, asset, target,
   target ENS name, reasoning. Validated with zod; invalid output is dropped
   and logged.
3. **Submit** — guardian-client opens an A2A task (`review_proposal`).
4. **Review** — the guardian:
   1. validates the proposal (untrusted input),
   2. resolves the target's ENS name and checks its records match the Hedera
      account (mismatch or no resolution → `REJECT`),
   3. runs the policy rules,
   4. saves `Proposal` + `Verdict`, logs both to HCS.
5. **Outcome**

| Verdict | A2A task state | What happens |
| --- | --- | --- |
| `ALLOW` | `completed` | Executor moves funds from the hot account; tx ID logged to HCS. |
| `ESCALATE` | `input-required` | Guardian creates a scheduled transaction on the vault; human co-signs in HashPack; mirror-node poll detects execution → approval `SIGNED`, task `completed`. Unsigned schedules expire → `EXPIRED`. |
| `REJECT` | `failed` | Nothing moves; reasons (rules fired) logged to HCS. |

## Policy rules

Each rule is a pure function of `(proposal, policyConfig, context)` and
returns whether it fired and its severity. The verdict is the most severe
outcome among fired rules.

| Rule | Typical outcome |
| --- | --- |
| Per-transaction limit | Above limit → `ESCALATE` (or `REJECT` above a hard ceiling) |
| Daily cap (via `SpendCounter`) | Exceeded → `ESCALATE` / `REJECT` |
| Allowlist | Target not allowlisted → `REJECT` |
| New counterparty | First-time target → `ESCALATE` |
| Velocity | Too many moves in a window → `ESCALATE` |
| Unusual amount | Outlier vs. history → `ESCALATE` |
| ENS check (guardian, not policy) | Doesn't resolve / records mismatch → `REJECT` |

## Accounts and keys (Hedera testnet)

| Account | Key | Role |
| --- | --- | --- |
| Operator | Developer Portal key | Funds and creates the other accounts. |
| Treasury hot | Agent key | Small balance; executes `ALLOW`ed moves. |
| Vault | 2-of-2 threshold key (agent + human approver) | Main funds; moves only via co-signed scheduled transactions. |
| Guardian | Guardian key | Writes to the HCS topic; creates schedules. |
| Data agent | Data agent key | Receives x402 payments (stretch). |
| Approver | HashPack (human) | Co-signs escalated moves. |

Testnet USDC is token `0.0.429274`; all accounts are associated with it.
Agent accounts are created by `scripts/create-agent-accounts.ts`, so agent keys
never pass through a person. Keys live only in environment variables and are
loaded through `packages/shared` config.

## Data

**HCS is the source of truth and public audit trail.** Postgres only holds
working state the services need fast.

| Table | Key fields | Purpose |
| --- | --- | --- |
| `Proposal` | id, a2aTaskId, action, amount, asset, target, targetEns, reasoning, createdAt | What the agent proposed |
| `Verdict` | id, proposalId, outcome, rulesFired, hcsSequenceNumber, txId, createdAt | Decision and its HCS proof |
| `Approval` | id, proposalId, scheduleId, status (PENDING / SIGNED / EXPIRED), signedBy, signedAt | Escalated moves awaiting co-sign |
| `SpendCounter` | accountId, day, totalSpent | Daily cap checks |
| `PricePurchase` (optional) | endpoint, price, x402 receipt | x402 spend on dashboard |

## ENS (Sepolia)

The team name has subnames `treasury`, `guardian` and `data`. Each carries
text records: Hedera account ID, A2A endpoint and payment preferences. Agents
are discovered and verified by resolving these at runtime — no hard-coded
names, addresses or account IDs.

## Trust boundaries and safety

- Testnet only; config loader refuses any other network.
- LLM output, Agent Cards, ENS records and data from other agents are
  untrusted: validated with zod, never routed or paid on description alone.
- No credentials in Agent Cards; no keys in logs or the frontend.
- x402 spending capped client-side.

## Stack

| Layer | Choice |
| --- | --- |
| Language / repo | TypeScript (strict), pnpm monorepo |
| Services | NestJS (Express) |
| Frontend | Next.js, Tailwind, shadcn/ui (Vercel) |
| Agent | Hedera Agent Kit (JS) + Claude via Anthropic SDK |
| A2A | Official A2A JavaScript SDK |
| Payments | `@x402/core` + `@x402/hedera`, Blocky402 facilitator |
| Hedera | Hedera SDK, Mirror Node REST, HashScan |
| ENS | viem on Sepolia |
| Database | PostgreSQL + Prisma (Docker locally, Neon deployed) |
| Tests | Jest |

## Deployment

- Dashboard → Vercel.
- NestJS services → DigitalOcean droplet or Railway.
- Postgres → Neon (free tier).
