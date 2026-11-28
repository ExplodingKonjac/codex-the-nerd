# Models

## Why routing is explicit

The nerd is an execution service, not a router. The calling agent must decide
how much capability the task deserves. Tool descriptions and server instructions
therefore carry a small, stable routing table instead of leaving the model id
unexplained.

| Model | Id / alias | Cost | When |
| --- | --- | --- | --- |
| GPT 6.2 Astra | `gpt-6.2-astra` / `astra` | Highest | Hardest work: subtle algorithms, concurrency, deep refactors, security-sensitive reviews. Escalate only when Sol has failed or the task is clearly above general implementation. |
| GPT 6.2 Sol | `gpt-6.2-sol` / `sol` | Economic (default) | General work: implementation from a precise plan, code review, debugging, tests, verification. |
| GPT 6.1 Terra | `gpt-6.1-terra` / `terra` | Cheapest | Dummy/mechanical work: boilerplate, renames, formatting, simple test scaffolding. Not for judgment-heavy work. |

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

The resolved id is echoed in `start_session` and per-turn overrides are allowed
in `send_task`/`fork_session`.

## Live catalog

`list_models` calls `model/list` on the running app-server (cached for five
minutes) and returns:

- `default_model` — Codex's current default.
- `models[]` — id, display name, description, reasoning efforts, service tiers,
  and `routing` for curated entries.
- `routing_stale` — true when a curated id is missing from the live catalog.

`doctor` runs the same check and reports `model_routing` as `ok` or `warn`.
`pnpm check:models` is the CI/release gate.

## Updating the table

1. Run `pnpm check:models` (or `codex-the-nerd doctor --json`) and inspect the
   live ids/descriptions.
2. Edit `packages/core/src/model-routing.ts` (`MODEL_ROUTING`,
   `DEFAULT_MODEL_ID`).
3. Update this page, the README table, and the plugin skill/rule wording.
4. Run `pnpm test` — snapshots assert the agent-facing table text.

Prefer stable aliases (`astra`, `sol`, `terra`) in skills; exact ids are
available for callers that need them.
