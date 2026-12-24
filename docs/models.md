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

## Dynamic discovery & auto-selection

`codex-the-nerd` automatically reads the live Codex model catalog via `model/list` (paginated), analyzes each visible model's capabilities, and persists the result together with user preferences in a single JSON file:

- Default path: `~/.config/codex-the-nerd/models.json` (respects `XDG_CONFIG_HOME`)
- Override path: `CODEX_NERD_MODEL_CONFIG=/path/to/models.json`
- Cache TTL: `CODEX_NERD_MODEL_CATALOG_TTL_HOURS` (default `24`)
- Hybrid analysis: metadata heuristics run first; only unknown/low-confidence models trigger an ephemeral read-only Codex session when `CODEX_NERD_LLM_MODEL_ANALYSIS` (default `true`) and `user.llmAnalysis` are enabled. Results are cached and reused until catalog metadata changes or a refresh is requested.

### Preserving user decisions

`models.json` separates `user` preferences from the auto-managed `catalog` section. Automatic refreshes **never** overwrite your `user` block, and malformed JSON files are left untouched with a warning.

```json
{
  "version": 1,
  "user": {
    "mode": "auto",
    "defaultModel": null,
    "tierOverrides": { "hard": "gpt-6.2-astra" },
    "disabledModels": [],
    "modelOverrides": {
      "some-model-id": { "tier": "general", "cost": "economical", "notes": "preferred" }
    },
    "llmAnalysis": true
  },
  "catalog": { "...": "auto-managed" }
}
```

Precedence when calling `spawn_subagent`:

1. Explicit `model` argument (exact model ID, tier alias `hard`/`general`/`cheap`, or legacy alias `astra`/`sol`/`terra`). Passing `"auto"` explicitly opts into task-based auto-selection (unless `user.mode` is `"fixed"`).
2. `user.mode: "fixed"` (uses `user.defaultModel`, else `CODEX_NERD_DEFAULT_MODEL`, else catalog default).
3. Explicit `CODEX_NERD_DEFAULT_MODEL` **only when `model` is omitted** (passing `model: "auto"` skips the environment default in auto mode).
4. Automatic task-based selection from the active `tierMapping` (`hard` / `general` / `cheap`).

## Live catalog & CLI

- MCP tool: `list_models` (pass `refresh: true` to force re-reading and re-analyzing from Codex).
- CLI: `codex-the-nerd models [--refresh] [--json]`
- Diagnostics: `doctor` reports both `model_routing` and `model_catalog`.
- Curated check: `pnpm check:models` checks curated aliases against a logged-in Codex installation.

## Updating the table

1. Run `pnpm check:models` (or `codex-the-nerd doctor --json`) and inspect the
   live ids/descriptions.
2. Edit `packages/core/src/model-routing.ts` (`MODEL_ROUTING`,
   `DEFAULT_MODEL_ID`).
3. Update this page, the README table, and the plugin skill/rule wording.
4. Run `pnpm test` — snapshots assert the agent-facing table text.

Prefer stable aliases (`astra`, `sol`, `terra`) in skills; exact ids are
available for callers that need them.
