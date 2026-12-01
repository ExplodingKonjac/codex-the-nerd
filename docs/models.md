# Models

## Why routing is explicit

The nerd is an execution service, not a router. The calling agent must decide
how much capability the task deserves. The server instructions carry the routing table.

| Model | Id / alias | Cost | When |
| --- | --- | --- | --- |
| GPT 6.2 Astra | `gpt-6.2-astra` / `astra` | Highest | Hardest work: subtle algorithms, concurrency, deep refactors, security-sensitive reviews. Escalate only when Sol has failed or the task is clearly above general implementation. |
| GPT 6.2 Sol | `gpt-6.2-sol` / `sol` | Most economic (default) | Most general work: codebase search and technical research, implementation from a precise plan, code review, debugging, tests, verification. |
| GPT 6.1 Terra | `gpt-6.1-terra` / `terra` | Cheapest | Dummy work: simple lookups, boilerplate, renames, formatting, simple test scaffolding. Not for judgment-heavy work. |

This wording is curated for delegation. Codex's own `model/list` descriptions
may differ (for example, Terra's catalog text emphasizes visual understanding
and computer use); the curated table is authoritative for *when to delegate
what*.

## Resolution

`resolveModel(input)`:

1. Empty/omitted → `CODEX_NERD_DEFAULT_MODEL` (default `gpt-6.2-sol`).
2. `astra`/`sol`/`terra` (case-insensitive) → curated id.
3. Exact curated id → curated entry.
4. Anything else → passed to Codex unchanged, with a warning on the session.

Choose the model when calling `spawn_subagent`. Follow-up input uses the conversation's settings.

## Live catalog

`doctor` checks the catalog and reports `model_routing` as `ok` or `warn`.
Use `pnpm check:models` to check curated aliases against a logged-in Codex installation.

## Updating the table

1. Run `pnpm check:models` (or `codex-the-nerd doctor --json`) and inspect the
   live ids/descriptions.
2. Edit `packages/core/src/model-routing.ts` (`MODEL_ROUTING`,
   `DEFAULT_MODEL_ID`).
3. Update this page, the README table, and the plugin skill/rule wording.
4. Run `pnpm test` — snapshots assert the agent-facing table text.

Prefer stable aliases (`astra`, `sol`, `terra`) in skills; exact ids are
available for callers that need them.
