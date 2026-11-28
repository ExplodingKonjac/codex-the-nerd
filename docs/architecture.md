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
| `packages/mcp-server` | `codex-the-nerd` | `mcp` and `doctor` CLI, 12 tools, 5 prompts, rendering |
| `packages/opencode-plugin` | `codex-the-nerd-opencode` | OpenCode 2.x adapter that registers the MCP server and `/nerd` |

`codex-the-nerd` is bundled with core inlined, so the npm artifact is self-contained apart from its declared dependencies (`@modelcontextprotocol/sdk`, `zod`).

## Session identity

A **`session_id` is the Codex thread id** (UUIDv7). There is no second session registry:

- `start_session` calls `thread/start`.
- Any tool call on an unknown id calls `thread/resume` (or `thread/read`) to reattach.
- `list_sessions` queries `thread/list` with `cwd` and `sourceKinds: ["appServer"]`.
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

- Workspace resolution: explicit arg → MCP `roots/list` → `CLAUDE_PROJECT_DIR` → `CODEX_NERD_WORKSPACE` → process cwd. Allowed roots include the MCP roots plus `CODEX_NERD_ALLOWED_ROOTS`.
- Symlinks are resolved before containment checks; `.git` metadata, `/`, and the home directory itself are rejected.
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

The repo root is also the Claude marketplace (`.claude-plugin/marketplace.json`). OpenCode has no portable plugin format, so it gets a thin npm adapter. This is the "marketplace + plugin fusion" structure: one catalog, one plugin body, one server, host-specific adapters only where the host requires them.

See [decisions/0002-fused-plugin.md](decisions/0002-fused-plugin.md).
