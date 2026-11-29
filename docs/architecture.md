# Architecture

## Shape

```
Claude Code / Antigravity / OpenCode
        │  stdio MCP
        ▼
codex-the-nerd (Node.js, TypeScript)
  ├─ tools             validation and rendering
  ├─ subagent manager  SQLite registry, dispatch, and batch observation
  ├─ session manager   per-thread state and history
  ├─ app-server client typed JSON-RPC
  └─ config / logging / doctor / model routing
        ▼  `codex app-server --listen stdio://`
Codex (threads, turns, sandbox, auto-review, model catalog)
```

One app-server child is spawned lazily per MCP process and multiplexes all tasks.
Codex persists conversation history under `CODEX_HOME`. SQLite persists public IDs
and submission metadata.

## Packages

| Package | Name | Responsibility |
| --- | --- | --- |
| `packages/core` | `@codex-the-nerd/core` (private) | app-server protocol types, JSON-RPC client, session manager, workspace policy, prompts, model routing |
| `packages/mcp-server` | `codex-the-nerd` (private) | `mcp`, `doctor`, and `migrate` CLI, six tools and five prompts |

`packages/mcp-server` is private: the shipped artifact is the bundled
`plugins/codex-nerd/server/index.js`, built by `scripts/build-plugin.mjs` with
all runtime dependencies inlined.

## Distribution

The plugin is self-contained; nothing is installed from npm.

- `pnpm build:plugin` bundles `packages/mcp-server` (with core, the MCP SDK, and
  zod inlined) into `plugins/codex-nerd/server/index.js`. The bundle is
  committed so installs from Git or a release zip need no build step.
- Each host config points at the bundle with its own root variable:
  Claude Code uses `${CLAUDE_PLUGIN_ROOT}/server/index.js`, Antigravity and
  Agent Plugins use `${PLUGIN_ROOT}/server/index.js`.
- CI rebuilds the bundle and fails if the committed copy differs from source;
  it also runs a stdio MCP smoke test against a simulated Codex app-server.
- OpenCode has no portable plugin format and is configured manually with an
  absolute path to the same bundle.

Users need Node.js ≥ 22.13 and a Codex installation.

## Identity and execution

- Spawn creates a thread, registers its ID, then dispatches the first task.
- SQLite claims coordinate submissions across MCP processes. An uncertain
  submission is reconciled against the last known task before retrying.
- Wait operations observe local notifications and periodically read persisted
  history for tasks owned by another process. Batch waits share a deadline
  and return compact status records.
- A terminal report reads Codex's item history newest-first with a bounded
  scan. Reviews, command outcomes, and recorded file changes contribute to
  the response.
- On reconnect, history is readable by the registered ID. Continued tasks
  use `thread/resume` before dispatch.

## App-server client

`AppServerClient` sends line-delimited JSON-RPC 2.0 over stdio:

- `initialize` with `{ experimentalApi: true, requestAttestation: false }`, then `initialized`.
- Typed wrappers for the ~20 methods used; `rawRequest` for future/unknown methods.
- Request correlation with timeouts (30 s default), unknown notifications ignored, malformed lines logged.
- Server→client requests are routed to the approval handler, which declines interactive requests and records them.
- stderr is logged at debug level and never mixed into stdout.
- On unexpected exit, pending requests reject; the next call restarts the child once and reattaches sessions.

The generated protocol types are vendored from `codex-cli 0.172.0` under `packages/core/src/protocol/generated` and regenerated with `pnpm gen:protocol`. See [compatibility.md](compatibility.md).

## Safety boundaries

- Workspace resolution: explicit arg → `CODEX_NERD_WORKSPACE` → MCP `roots/list` → `CLAUDE_PROJECT_DIR` → process cwd. There is no allowlist of roots; see [decisions/0005-no-allowed-roots.md](decisions/0005-no-allowed-roots.md).
- Symlinks are resolved before checks; `.git` metadata, `/`, and the home directory itself are rejected.
- Session sandbox defaults to `workspace-write`; approvals default to `on-request` + Codex `auto_review`.
- The MCP caller chooses `read-only` or `workspace-write`.

## Failure model

| Failure | Behavior |
| --- | --- |
| Codex missing/not logged in | `NerdError` with an actionable hint; `doctor` reports it |
| app-server method missing | mapped to `codex_unsupported` with an upgrade hint |
| app-server crash | in-flight requests reject, cache is cleared, next call reconnects |
| wait timeout | current status is returned, including `running` |
| approval request | declined and logged |
| auto-review unsupported | one retry with `approvals: "never"` + warning |
| stale curated model | `doctor` warning |

## Plugin fusion

`plugins/codex-nerd` is one body read three ways:

- **Claude Code**: `.claude-plugin/plugin.json`, `.mcp.json`, and the shared `skills/` scan.
- **Antigravity native**: root `plugin.json`, `mcp_config.json`, `skills/`, `rules/`.
- **Agent Plugins v1**: root `plugin.json` (`$schema: https://agent-plugins.org/schemas/1.0.0/...`), `mcp.json`, `skills/`.

The repo root is also the Claude marketplace (`.claude-plugin/marketplace.json`). The plugin body contains the server bundle, so a marketplace or GitHub install is fully self-contained. OpenCode consumes the same bundle through a manual MCP entry. This is the "marketplace + plugin fusion" structure: one catalog, one plugin body, one server.

See [decisions/0002-fused-plugin.md](decisions/0002-fused-plugin.md) and [decisions/0004-self-contained-bundle.md](decisions/0004-self-contained-bundle.md).
