# Sessions and turns

## Session lifecycle

```
start_session ──► idle ── send_task ──► active ── turn/completed ──► idle
                     ▲                    │
                     │                    ├─ interrupt_turn ──► interrupted (idle)
                     │                    └─ turn failed ──────► failed (idle)
                     └──── fork_session (new id)

close_session: detach (resumable) | archive (hidden) | delete (requires confirm)
```

A session is a Codex **thread**. It owns:

- workspace (`cwd`), git root, model routing,
- sandbox (`read-only` / `workspace-write` / `danger-full-access`),
- default reasoning effort (inherited by turns unless overridden),
- approvals (`auto_review` / `never`),
- the nerd developer contract + optional preset/caller instructions,
- title, preview, token usage, warnings, pending approval,
- an in-memory map of recent turns.

Sessions are persisted by Codex. After an MCP restart, `get_session`,
`send_task`, etc. reattach with `thread/resume`. Any Codex app-server thread id
in the workspace can be attached, not only ones this server created.

## Turn lifecycle

A turn is one assignment. `send_task` never blocks:

- If no turn is active, it calls `turn/start` with `{ input, outputSchema?,
  model?, effort? }`.
- If a turn is active and `mode` is `auto` (default) or `steer`, it calls
  `turn/steer` with `expectedTurnId`. A race where the turn just ended triggers
  a metadata refresh and, in `auto` mode, a fresh turn. If the turn is still
  active but not steerable, the call fails with `turn_conflict`.

Turn statuses exposed to callers: `running`, `completed`, `failed`,
`interrupted`, `cancelled` (wait cancelled or thread unloaded).

## Waiting

`wait_for_turn` is the only blocking tool.

- Default 60 s, max 300 s (`CODEX_NERD_WAIT_DEFAULT_SECONDS`,
  `CODEX_NERD_WAIT_MAX_SECONDS`). `0` is an immediate status check.
- The manager checks the terminal-turn cache before and after registering a
  waiter, so a completion that races the request is never lost.
- On completion it hydrates missing item payloads with `thread/items/list`,
  then extracts the final agent message, command evidence, and file changes.
- On timeout it returns `state: "running"` and the latest observed step. The
  turn keeps running; call again.
- A host abort (MCP cancellation) returns `state: "cancelled"` without
  interrupting the turn. Use `interrupt_turn` explicitly.
- Progress notifications are emitted every 5 s when the client supplies a
  progress token; this keeps host idle timeouts alive.

## Result shape

```json
{
  "session_id": "…",
  "turn_id": "…",
  "state": "completed",
  "report": "RESULT: pass\n…",
  "structured": { "…": "only when output_schema was supplied" },
  "evidence": [{ "command": "npm test", "exit_code": 0, "status": "completed" }],
  "changed_files": ["src/add.ts"],
  "usage": { "last": { "…": 0 }, "total": { "…": 0 } },
  "warnings": [],
  "next": "done"
}
```

Evidence is derived from `commandExecution` items (command, cwd, status, exit
code, duration, bounded output). File changes are derived from `fileChange`
items. The server does not claim tests passed; it reports what Codex executed.

## Stopping and branching

- `interrupt_turn` calls `turn/interrupt`; wait for the terminal `interrupted`
  status before sending a replacement task.
- `fork_session` calls `thread/fork`, optionally through `last_turn_id`, with an
  optional model and extra instructions. Forks are independent sessions.
- `close_session` detaches (unsubscribe), archives, or deletes. Active turns are
  interrupted first. Delete requires `confirm: true`.

## Limits and cleanup

- `CODEX_NERD_MAX_SESSIONS` (default 4) caps loaded sessions per MCP process.
- One active turn per session; concurrent sessions are allowed.
- `CODEX_NERD_MAX_TURN_MINUTES` optionally interrupts a turn that runs too long.
- In-memory maps are bounded (recent turns, event ring buffer); Codex's on-disk
  threads are the source of truth.
- On SIGINT/SIGTERM/stdin close, active turns are interrupted best-effort and
  the app-server child is closed. Threads remain resumable.
