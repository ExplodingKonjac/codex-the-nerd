# Architecture

## Shape

```
Claude Code / Antigravity / OpenCode
        │  stdio MCP (tools, prompts, progress, cancellation)
        ▼
codex-the-nerd (Node.js, TypeScript)
  ├─ tool layer        validation, rendering, truncation, progress
  ├─ session manager   per-thread state, event journal, waiters, limits
  ├─ CodexBackend      typed JSON-RPC client
  └─ config / logging / doctor / model routing
        ▼  `codex app-server --listen stdio://`
Codex (threads, turns, sandbox, auto-review, model catalog)
```

One app-server child is spawned lazily per MCP process and multiplexes every session. Codex persists threads under `CODEX_HOME`; the MCP server is intentionally stateless across restarts.

## Packages

| Package | Name | Responsibility |
| --- | --- | --- |
| `packages/core` | `@codex-the-nerd/core` (private) | app-server protocol types, JSON-RPC client, session manager, workspace policy, prompts, model routing |
| `packages/mcp-server` | `codex-the-nerd` (private) | `mcp` and `doctor` CLI, 12 tools, 5 prompts, rendering |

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
  it also runs the bundle's `--version` and `check:plugins` smoke checks.
- OpenCode has no portable plugin format and is configured manually with an
  absolute path to the same bundle.

Users still need Node.js ≥ 20.19 and a Codex installation.

## Session identity

A **`session_id` is the Codex thread id** (UUIDv7). There is no second session registry:

- `start_session` calls `thread/start`.
- Any tool call on an unknown id calls `thread/resume` (or `thread/read`) to reattach.
- `list_sessions` queries `thread/list` with `cwd` for interactive and app-server
  sources across all model providers.
- Sessions created by this server carry `threadSource: "codex-the-nerd"` and `managed: true`.
- Individual turns are addressed by Codex turn ids.

Consequences: sessions survive MCP restarts, can be resumed by id, and are visible to other Codex clients (IDE/TUI). Deleting Codex session files invalidates the ids.

## Turn lifecycle

```
send_task
  ├─ no active turn → turn/start
  └─ active turn    → turn/steer (expectedTurnId)
                         └─ on race/end → refresh → start a new turn

turn/started      → state active, create TurnState
item/started      → lastStep for progress
item/completed    → cache item/report
turn/completed    → state idle, hydrate items, resolve waiters
turn/interrupt    → terminal status "interrupted"
```

The manager keeps:

- a ring buffer of the last 500 events per thread (debugging),
- the last 20 turns per thread with terminal snapshots,
- a waiter set keyed by thread, so a turn that finishes before `wait_for_turn` returns is not lost.

`wait_for_turn` first checks for a terminal snapshot, then registers a waiter and re-checks. On completion the manager hydrates the turn through `thread/items/list` if the completion payload only carried a summary, then resolves waiters. Timeouts resolve as `running`; caller aborts resolve as `cancelled` without interrupting the turn.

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
- `danger-full-access` is gated by `CODEX_NERD_ALLOW_DANGER=1`.
- Attachment paths must resolve inside the session workspace.

## Failure model

| Failure | Behavior |
| --- | --- |
| Codex missing/not logged in | `NerdError` with an actionable hint; `doctor` reports it |
| app-server method missing | mapped to `codex_unsupported` with an upgrade hint |
| app-server crash | in-flight requests reject; sessions marked stale; one restart on next call |
| turn timeout | `wait_for_turn` returns `running`, not an error |
| approval request | declined, recorded on the session, surfaced in warnings |
| auto-review unsupported | one retry with `approvals: "never"` + warning |
| stale curated model | `list_models.routing_stale`, `doctor` warning, no hard failure |

## Plugin fusion

`plugins/codex-nerd` is one body read three ways:

- **Claude Code**: `.claude-plugin/plugin.json`, `.mcp.json`, and the shared `skills/` scan.
- **Antigravity native**: root `plugin.json`, `mcp_config.json`, `skills/`, `rules/`.
- **Agent Plugins v1**: root `plugin.json` (`$schema: https://agent-plugins.org/schemas/1.0.0/...`), `mcp.json`, `skills/`.

The repo root is also the Claude marketplace (`.claude-plugin/marketplace.json`). The plugin body contains the server bundle, so a marketplace or GitHub install is fully self-contained. OpenCode consumes the same bundle through a manual MCP entry. This is the "marketplace + plugin fusion" structure: one catalog, one plugin body, one server.

See [decisions/0002-fused-plugin.md](decisions/0002-fused-plugin.md) and [decisions/0004-self-contained-bundle.md](decisions/0004-self-contained-bundle.md).
