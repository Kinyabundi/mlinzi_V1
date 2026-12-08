# Mlinzi

A guardrail layer for an AI treasury agent on Hedera testnet. The LLM proposes
treasury moves; a guardian service decides — **ALLOW**, **ESCALATE** (human
co-sign via a scheduled transaction) or **REJECT** — and every decision is
logged to the Hedera Consensus Service.

Built for ETHGlobal Agentic Markets. See [architecture.md](architecture.md).

> Testnet only.

## How the agent decides

Two separate brains, on purpose: **Claude proposes, a deterministic policy
decides.** The LLM can never move money on its own.

1. **Find peers (ENS).** The treasury agent looks up `guardian.<team>` and
   `data.<team>` on ENS (Sepolia) and reads their A2A Agent Card URL, x402
   endpoint and Hedera account from the records. Logged to HCS as
   `agents_discovered`.
2. **Gather facts.** Live balances of the hot account and the vault from the
   mirror node, plus the HBAR/USD price **bought from the data agent over
   x402** (0.01 HBAR, settled by Blocky402). The price lets Claude value HBAR
   holdings in USD and size moves against the USDC target.
3. **Claude proposes.** Claude (Anthropic API) gets its mandate
   (`apps/treasury-agent/mandate.json`: pay known vendors what is owed, keep
   about 5 USDC hot, sweep surplus to the vault, propose nothing when nothing
   is needed), the facts, and any incoming request (an invoice). It returns
   exactly one of: a `Proposal` (`TRANSFER` or `VAULT_DEPOSIT`, amount, asset,
   target, target ENS name, reasoning), `NO_ACTION`, or an invalid answer.
   Everything is validated with zod and logged to HCS, including "no action".
4. **The guardian decides.** The proposal goes to the guardian agent as an A2A
   task (`review_proposal`). The guardian is an agent (its own service, Agent
   Card, Hedera account and ENS name) but contains **no LLM**: it verifies the
   target's ENS name (ENSIP-28 record + signed consent) and runs the pure
   rules in `packages/policy`:

   | Rule | Outcome |
   | --- | --- |
   | Target's ENS name doesn't verify | REJECT (no ENS name on a transfer: ESCALATE) |
   | Target not on the allowlist | REJECT |
   | `VAULT_DEPOSIT` not going to the vault | REJECT |
   | Per-transaction limit (USDC: >10 escalate, >100 reject) | ESCALATE / REJECT |
   | Daily cap (USDC: >50 escalate, >200 reject) | ESCALATE / REJECT |
   | First payment to a counterparty | ESCALATE |
   | Velocity (5+ payments in 10 min) | ESCALATE |
   | Unusual amount (over 3× the median payment) | ESCALATE |

   The most severe outcome wins. Proposal and verdict both go to HCS.
5. **Act on the verdict.**
   - **ALLOW** → the treasury agent pays from the hot account (HTS transfer).
   - **ESCALATE** → the guardian creates a Hedera **scheduled transaction** on
     the 2-of-2 vault; a human co-signs in HashPack from the dashboard. The
     agent alone can never move vault funds.
   - **REJECT** → nothing moves.

**Where the rules live:** limits, velocity and unusual-amount settings in
[`apps/guardian/policy.json`](apps/guardian/policy.json); the allowlist and
trusted counterparties in the guardian's env (`POLICY_ALLOWLIST`,
`POLICY_KNOWN_COUNTERPARTIES`). Change either and restart the guardian.

**Hedera services used:** HTS (USDC), HCS (audit trail), Scheduled
Transactions (human co-sign), mirror node (balances, settlement checks),
x402 on `hedera:testnet` via Blocky402.

## Layout

| Path | What |
| --- | --- |
| `apps/guardian` | NestJS A2A server — `review_proposal` |
| `apps/treasury-agent` | NestJS LLM agent + A2A client |
| `apps/data-agent` | NestJS seller: HBAR/USD price over x402 (Blocky402 facilitator) |
| `apps/dashboard` | Next.js read-only dashboard: HCS decision log, balances, pending approvals |
| `packages/shared` | zod schemas, types, config loader |
| `packages/hedera` | Hedera client, HCS logger, mirror node helpers |
| `packages/policy` | Pure policy functions + tests |
| `packages/db` | Prisma schema + client |
| `scripts/` | Account, topic and vault setup; smoke test (`@mlinzi/scripts`) |

## Setup

Requirements: Node.js 22+, pnpm (via `corepack enable`), Docker.

```bash
corepack enable
pnpm install
cp .env.example .env        # fill in values — never commit .env
pnpm db:up                  # local Postgres on :5432
pnpm db:migrate             # apply Prisma migrations
pnpm build
```

### One-time Hedera setup

Needs `HEDERA_OPERATOR_ID` and `HEDERA_OPERATOR_KEY` in `.env` (a testnet
ECDSA account from portal.hedera.com).

```bash
pnpm accounts:create   # treasury hot, guardian, data agent; keys → .env, USDC associated
pnpm topic:create      # HCS decision-log topic; ID → .env, writes entry #1
```

Both are safe to re-run (they skip what exists; `--force` replaces). Keys are
written to `.env` and never printed. The vault account is created on Day 2 by
`setup-vault-threshold-key.ts`, since its 2-of-2 key needs the approver.

## Commands

| Command | Does |
| --- | --- |
| `pnpm build` | Build all packages and apps |
| `pnpm test` | Jest in every workspace |
| `pnpm lint` | ESLint across the repo |
| `pnpm typecheck` | `tsc --noEmit` in every workspace |
| `pnpm db:migrate` | Create/apply Prisma migrations (dev) |
| `pnpm accounts:create` / `pnpm topic:create` | One-time Hedera setup (above) |
| `pnpm --filter @mlinzi/guardian start` | Run the built guardian (A2A on :3001) |
| `pnpm smoke` | Send allow / escalate / reject proposals to a running guardian |
| `pnpm --filter @mlinzi/dashboard dev` | Dashboard on http://localhost:3100 |
| `pnpm hcs:log` | Print the decoded HCS decision log |
| `pnpm usdc:move <amount> --to treasury\|vault` | Operator top-up: move test USDC the data agent earned back to the treasury (not an agent move; skips the guardian) |
| `pnpm --filter @mlinzi/guardian dev` | Run the guardian with watch (port 3001) |
| `pnpm --filter @mlinzi/treasury-agent dev` | Run the treasury agent with watch (port 3002) |

Each service exposes `GET /health`.

## Guardian (A2A)

- Agent Card: `GET /.well-known/agent-card.json` (A2A protocol 1.0)
- JSON-RPC endpoint: `POST /a2a/jsonrpc`, skill `review_proposal`
- Send one message with a data part matching the `Proposal` schema
  (`packages/shared`). The task ends `completed` (ALLOW), `input-required`
  (ESCALATE: human co-sign) or `failed` (REJECT or invalid input), with a
  `verdict` artifact holding the rules fired and HCS sequence numbers.
- Policy limits: `apps/guardian/policy.json`. Allowlist and trusted
  counterparties: `POLICY_ALLOWLIST`, `POLICY_KNOWN_COUNTERPARTIES` in `.env`.

## x402 data purchases

Before each decision the treasury agent buys an HBAR/USD price from the data
agent over **x402** on `hedera:testnet`, settled by the **Blocky402**
facilitator (open access on testnet, no API key; it pays the network fee).

- Seller (`apps/data-agent`): `GET /price/hbar-usd` answers `402 Payment
  Required` with x402 v2 terms: 0.01 HBAR (`X402_PRICE_TINYBARS`) to the data
  agent's account. The price itself is Hedera's network exchange rate.
- Buyer (`apps/treasury-agent/src/market`): auto-signs only up to
  `X402_MAX_AUTO_PAY_USD` ($1, converted to tinybars at the network rate);
  anything dearer is refused. Each purchase or refusal is logged to HCS, with
  the amount paid read back from the settlement transaction on the mirror node.

## Dashboard

`apps/dashboard` is read-only and built entirely from public data: the HCS
topic and account balances from the Hedera mirror node. It holds no keys and no
database connection. It reads only these public IDs (from the root `.env`
locally, or project env vars when deployed): `HEDERA_NETWORK`,
`HEDERA_MIRROR_NODE_URL`, `HCS_TOPIC_ID`, `USDC_TOKEN_ID`,
`TREASURY_HOT_ACCOUNT_ID`, `VAULT_ACCOUNT_ID`, `DATA_AGENT_ACCOUNT_ID`,
`GUARDIAN_ACCOUNT_ID`, `APPROVER_ACCOUNT_ID`.

**Run the agent** panel: preset scenarios (routine, small invoice → ALLOW,
large invoice → ESCALATE, double charge → Claude declines, new vendor →
Claude declines, fooled agent → guardian REJECTs) start one real cycle. The
last two use `DEMO_UNKNOWN_VENDOR_ACCOUNT_ID`, a testnet account that is not
on the allowlist. "Fooled agent" skips Claude and sends the bad proposal
straight to the guardian, as if the LLM had been prompt-injected; the run
logs `simulated_compromise` to HCS first so the record stays honest. The dashboard finds the treasury agent through ENS
(`agent-endpoint[web]` on `treasury.<team>`) and passes through the
`RUN_TOKEN` typed into the page; it never stores the token, and only fixed
scenario text is sent, never free-form prompts.

## Deploy

| Part | Host | Config |
| --- | --- | --- |
| Guardian, treasury agent, data agent, dashboard, Postgres | Render (free) | [`render.yaml`](render.yaml) Blueprint |
| Dashboard (alternative) | Vercel | [`apps/dashboard/vercel.json`](apps/dashboard/vercel.json), Root Directory `apps/dashboard` |

1. Render → Blueprints → **New Blueprint Instance** → this repo. It creates
   the four services and the database. The guardian's build runs `prisma migrate deploy`.
2. In each Render service → Environment → **Add from .env**, paste only the
   variables that service needs (see the table above). Keys never go in
   `render.yaml`. Redeploy.
3. The dashboard needs only its public IDs (see Dashboard). To host it on
   Vercel instead: import the repo with Root Directory `apps/dashboard`.
4. Point ENS at the public URLs: set `GUARDIAN_URL`, `DATA_AGENT_URL` (and
   `TREASURY_AGENT_URL`) in the local `.env` to the Render URLs and run
   `pnpm ens:setup`. The treasury agent finds its peers through ENS.

The guardian advertises Render's `RENDER_EXTERNAL_URL` in its Agent Card
unless `GUARDIAN_URL` is set. On a public host, set `RUN_TOKEN` (the Blueprint
generates one): `POST /run` then needs `Authorization: Bearer <RUN_TOKEN>`.
Render's free services sleep after 15 minutes idle; the first request wakes
them (about a minute).

## Environment variables

See [.env.example](.env.example). Keys are loaded only through the config
loader in `packages/shared` (`loadConfig` + a per-service zod schema):

- Services read the nearest `.env` at startup (Node's built-in loader) or
  use variables injected by the host.
- Each service **fails fast** at boot, listing every missing or malformed
  variable by name. Values are never printed.
- **Testnet only:** `HEDERA_NETWORK` must be `testnet` and
  `HEDERA_MIRROR_NODE_URL` must be a testnet mirror node.

| Consumer | Required now |
| --- | --- |
| Operator scripts | `HEDERA_NETWORK`, `HEDERA_MIRROR_NODE_URL`, `USDC_TOKEN_ID`, `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY` |
| Guardian | network vars, `GUARDIAN_ACCOUNT_ID`, `GUARDIAN_PRIVATE_KEY`, `TREASURY_HOT_ACCOUNT_ID`, `HCS_TOPIC_ID`, `DATABASE_URL`, `GUARDIAN_URL`, `POLICY_ALLOWLIST`, `POLICY_KNOWN_COUNTERPARTIES`, `GUARDIAN_PORT` (default 3001) |
| Treasury agent | network vars, `TREASURY_HOT_ACCOUNT_ID`, `TREASURY_HOT_PRIVATE_KEY`, `VAULT_ACCOUNT_ID`, `DATA_AGENT_ACCOUNT_ID`, `HCS_TOPIC_ID`, `ANTHROPIC_API_KEY`, `ENS_TEAM_NAME`, `SEPOLIA_RPC_URL`; optional `RUN_TOKEN`, `DEMO_UNKNOWN_VENDOR_ACCOUNT_ID`, `AGENT_INTERVAL_MINUTES`, `X402_MAX_AUTO_PAY_USD`, `TREASURY_AGENT_PORT` (default 3002) |
| Data agent | network vars, `DATA_AGENT_ACCOUNT_ID`, `X402_FACILITATOR_URL`; optional `X402_PRICE_TINYBARS`, `DATA_AGENT_PORT` (default 3003) |

`ENS_UNIVERSAL_RESOLVER` (optional; guardian, treasury agent, dashboard,
`ens:setup`) sends ENS lookups to a specific Universal Resolver instead of
viem's default, ENS's canonical proxy `0xeeee…eeee`. Sepolia is a moving
target: in December 2026 that proxy was pointed back at a build that can't
see ENSv2 names, so every lookup returned "no resolver" while the records
were still on-chain. Setting this to ENS's UniversalResolverV2
(`0x24e1d8e068620b647ca097f961a61055f4f42d72` on Sepolia) fixed it. Leave it
blank once the canonical proxy works again.

LLM, x402, ENS and vault variables are validated too, and become required
as those features land.

## Hedera

All on testnet.

| What | ID |
| --- | --- |
| HCS decision-log topic | [`0.0.11706900`](https://hashscan.io/testnet/topic/0.0.11706900) |
| Treasury hot account | [`0.0.11706890`](https://hashscan.io/testnet/account/0.0.11706890) |
| Guardian account | [`0.0.11706891`](https://hashscan.io/testnet/account/0.0.11706891) |
| Data agent account | [`0.0.11706892`](https://hashscan.io/testnet/account/0.0.11706892) |
| Testnet USDC | `0.0.429274` |

The topic's submit key is 1-of-2 (guardian, treasury hot), so only Mlinzi
services can write to it.

### Verdicts on HCS (smoke test, Dec 3)

| Path | Proposal | Task state | HCS | Proof |
| --- | --- | --- | --- | --- |
| ALLOW | 1 USDC → data agent | `completed` | #3 | [HashScan](https://hashscan.io/testnet/transaction/0.0.11706891-1796300071-832710543) |
| ESCALATE | 25 USDC → data agent (over per-tx limit) | `input-required` | #5 | [HashScan](https://hashscan.io/testnet/transaction/0.0.11706891-1796300076-028253460) |
| REJECT | 1 USDC → account not on allowlist | `failed` | #7 | [HashScan](https://hashscan.io/testnet/transaction/0.0.11706891-1796300074-783639002) |

Each review writes a `PROPOSAL` entry then a `VERDICT` entry (sequence numbers 2–7).

## ENS (ENSv2 on Sepolia)

The agents are an ENS fleet under **`mlinzi.eth`**: records-only ENSv2
subnames on the name's PermissionedResolver, written by a manager key the
owner delegated to with **Enhanced Access Control** (text / data / address
roles only, never relink or upgrade). Set up with `pnpm ens:setup`; verify
with `pnpm ens:setup --check`.

| Name | Hedera account | Records |
| --- | --- | --- |
| `treasury.mlinzi.eth` | `0.0.11706890` | agent-context, accounts[296] + consent, payment-preference (USDC, HBAR) |
| `guardian.mlinzi.eth` | `0.0.11706891` | agent-context, **agent-endpoint[a2a]** (Agent Card), accounts[296] + consent |
| `data.mlinzi.eth` | `0.0.11706892` | agent-context, **agent-endpoint[web]** (x402 price), accounts[296] + consent, payment-preference (HBAR, USDC) |

- **ENSIP-26** `agent-context` (JSON) and `agent-endpoint[a2a|web]`.
- **ENSIP-28** `accounts[296]` lists the agent's Hedera testnet EVM address
  (chain 296); `accounts[296][<addr>]` holds an EIP-712 consent **signed by
  the agent's own key** (Hedera ECDSA keys are secp256k1, so the signature
  recovers to the account's EVM alias).
- **ENSIP-31** `payment-preference`: ERC-7930 entries for Hedera testnet USDC
  (`0.0.429274` as its long-zero EVM address) and native HBAR.
- **ENSIP-11** address for coin type `0x80000000 | 296`.
- **EAC**: each agent's address may update its own `agent-context`.

How ENS is used, not just published:

- The treasury agent **discovers** the guardian's A2A endpoint and the data
  agent's price endpoint, account and payment preferences from ENS at runtime
  (`.env` URLs are only fallbacks), and won't pay in an asset the seller's
  ENSIP-31 preferences don't list.
- The guardian **verifies** every `targetEns`: the name must list the target's
  Hedera EVM address with a valid signed consent, or the proposal is REJECTed
  (`ens_identity`). Transfers with no ENS identity escalate to a human
  (`requireTargetEns` in `policy.json`). The smoke test includes a spoof case.
