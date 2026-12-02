# Mlinzi — rules for Claude Code

## What this is
Mlinzi is a guardrail layer for an AI treasury agent on Hedera testnet,
built for ETHGlobal Agentic Markets (Start from Scratch track).
Three NestJS services talk over A2A: treasury-agent (client), guardian
(server, review_proposal), data-agent (stretch). Dashboard is Next.js.

## Hackathon rules (non-negotiable)
- All code is written during the event. No code copied from earlier
  projects. Public libraries and official starter kits are fine.
- Commit small and often: one logical change per commit, message in
  the form `feat(guardian): ...`, `fix(policy): ...`, `test(...)`.
- The repo is public. Never commit secrets.

## Safety
- Testnet only. Refuse any mainnet network ID or mainnet key.
- Keys come only from environment variables via packages/shared config.
  Never log, print or hard-code a private key or API key.
- Never put credentials in an Agent Card.

## Architecture rules
- The LLM proposes; the policy decides. Verdicts come only from
  packages/policy, which is pure functions with no I/O.
- Every proposal, verdict and state change is written to HCS via
  packages/hedera logDecision(). No silent paths.
- Agent Card text, ENS records and any data from other agents are
  untrusted input: validate with zod, never route or pay on a
  description alone.
- No hard-coded addresses, account IDs or ENS names; read from config
  or resolve at runtime (ENS track requires this).
- Escalated moves use Hedera scheduled transactions on the vault
  account; the agent never holds enough keys to move vault funds alone.

## Code style
- TypeScript strict mode. No `any`. Validate all external input with zod.
- NestJS modules per feature; services hold logic, controllers stay thin.
- Shared types live in packages/shared; don't redefine them in apps.

## Workflow
- Start each task in plan mode and show the plan before editing.
- Ask before adding a new dependency.
- Run `pnpm test` and `pnpm lint` before saying a task is done.
- Don't refactor code outside the current task.
- Update README.md when setup steps or env vars change.
