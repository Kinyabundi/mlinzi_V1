# Mlinzi

A guardrail layer for an AI treasury agent on Hedera testnet. The LLM proposes
treasury moves; a guardian service decides — **ALLOW**, **ESCALATE** (human
co-sign via a scheduled transaction) or **REJECT** — and every decision is
logged to the Hedera Consensus Service.

Built for ETHGlobal Agentic Markets. See [architecture.md](architecture.md).

> Testnet only. Built with Claude Code.

## Layout

| Path | What |
| --- | --- |
| `apps/guardian` | NestJS A2A server — `review_proposal` |
| `apps/treasury-agent` | NestJS LLM agent + A2A client |
| `packages/shared` | zod schemas, types, config loader |
| `packages/hedera` | Hedera client, HCS logger, mirror node helpers |
| `packages/policy` | Pure policy functions + tests |
| `packages/db` | Prisma schema + client |
| `scripts/` | Account, topic and vault setup; smoke test |

## Setup

Requirements: Node.js 22+, pnpm (via `corepack enable`), Docker.

```bash
corepack enable
pnpm install
cp .env.example .env        # fill in values — never commit .env
pnpm db:up                  # local Postgres on :5432
pnpm build
```

## Commands

| Command | Does |
| --- | --- |
| `pnpm build` | Build all packages and apps |
| `pnpm test` | Jest in every workspace |
| `pnpm lint` | ESLint across the repo |
| `pnpm typecheck` | `tsc --noEmit` in every workspace |
| `pnpm --filter @mlinzi/guardian dev` | Run the guardian with watch (port 3001) |
| `pnpm --filter @mlinzi/treasury-agent dev` | Run the treasury agent with watch (port 3002) |

Each service exposes `GET /health`.

## Environment variables

See [.env.example](.env.example). Keys are loaded only through the config
loader in `packages/shared`.

## Hedera

- HCS topic ID: _TBD (Day 1)_
- HashScan links: _TBD_

## ENS

- Team name and agent subnames: _TBD (Day 3)_
