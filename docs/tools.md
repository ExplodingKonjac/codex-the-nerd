# Tools

The server key is `codex`. Claude Code exposes tools as
`mcp__plugin_codex-nerd_codex__<tool>`; OpenCode as `codex_<tool>`; Antigravity
usually shows the declared tool name. The descriptions below are the contract
the calling model sees (abbreviated here).

Every tool returns a text result plus `structuredContent`. Errors return
`isError: true` with a stable `{ code, message, hint? }` payload.

## Model routing

`start_session`, `send_task`, `list_models`, and the server instructions carry:

- **GPT 6.2 Astra** (`gpt-6.2-astra`, `astra`) — hardest work, most expensive.
- **GPT 6.2 Sol** (`gpt-6.2-sol`, `sol`) — general work, default, most economic.
- **GPT 6.1 Terra** (`gpt-6.1-terra`, `terra`) — dummy/mechanical work, cheapest.

Unknown model ids pass through to Codex with a warning. `list_models` returns
the live catalog and marks the curated entries.

## `start_session`

Create a Codex thread in a workspace.

| Field | Type | Notes |
| --- | --- | --- |
| `workspace` | string? | Absolute, or relative to the MCP root. Defaults to the client root. |
| `title` | string? | Human title, set with `thread/name/set`. |
| `model` | string? | Exact id or `astra`/`sol`/`terra`. Default `gpt-6.2-sol`. |
| `reasoning_effort` | enum? | Default for subsequent turns (`low` … `ultra`, model-dependent). |
| `sandbox` | enum | `read-only`, `workspace-write` (default), `danger-full-access`. |
| `approvals` | enum | `auto_review` (default) or `never`. |
| `preset` | enum? | `implement`, `review`, `debug`, `test`, `verify`, `algorithm`. |
| `instructions` | string? | Extra instructions inside the nerd contract. |
| `ephemeral` | boolean | Do not persist the thread. |

Returns `session_id`, resolved workspace/model/sandbox/approvals, `managed`, and
warnings (including auto-review fallback).

## `send_task`

Send a self-contained assignment. Returns immediately.

Key fields: `session_id`, `task`, `acceptance_criteria[]`, `constraints[]`,
`preset?`, `output_schema?`, `model?`, `reasoning_effort?`, `mode` (`auto` |
`steer`), `images[]`.

`auto` steers an active turn when possible, otherwise starts a new turn.
`steer` requires an active turn. The wrapped prompt is:

```
ASSIGNMENT
Goal: ...
Acceptance criteria: ...
Constraints: ...
Evidence required: ...
```

Returns `{ session_id, turn_id, state: "started" | "steered" }`.

## `wait_for_turn`

Wait for the latest (or specified) turn.

- `timeout_seconds`: default 60, max 300 (configurable). `0` is an immediate
  status check.
- Emits MCP progress notifications every 5 s with the latest observed step.
- On timeout returns `state: "running"`, `next: "call_wait_again"` — not an
  error.
- On caller abort returns `state: "cancelled"` without interrupting the turn.
- On completion returns `report`, `structured` (when an output schema was
  supplied), `evidence` (commands with exit codes), `changed_files`, `usage`,
  `warnings`, and `next: "done"`.

## `get_session`

Workspace, model/tier, sandbox, approvals, thread status, active turn, token
usage, pending approval, warnings, and a summary of the last turn.

## `list_sessions`

`workspace?`, `managed_only?`, `include_archived?`, `limit?` (default 20).
Queries Codex app-server threads, newest first, scoped to the workspace when one
can be resolved. `managed` marks threads created with `threadSource:
"codex-the-nerd"`.

## `interrupt_turn`

Interrupt the active turn (`turn/interrupt`). The session and its context
remain. The terminal turn is reported as `interrupted`.

## `fork_session`

Fork a thread, optionally through `last_turn_id`, with an optional model and
extra instructions. Returns a new `session_id`. Use it for parallel
alternatives; forks are independent.

## `get_transcript`

Paged transcript, newest first. Normalized item types: `user_message`,
`agent_message`, `command`, `file_change`, `mcp_tool_call`, `plan`, `reasoning`
(opt-in), `tool_output`, `web_search`, `image_view`. Long text and command output
are truncated; the response includes `next_cursor`.

## `get_changes`

Changed files and unified diffs for `scope: "turn" | "session"`, optionally
filtered by `path`. Aggregates `fileChange` items, bounded to 60k characters
with a `truncated` flag.

## `review_changes`

Starts Codex's native review (`review/start`) on the given thread:

- `target: "uncommittedChanges"`
- `target: "baseBranch"` + `branch`
- `target: "commit"` + `sha`
- `target: "custom"` + `instructions`

Returns a `turn_id`; read the findings with `wait_for_turn`.

## `list_models`

Live Codex catalog: ids, display names, descriptions, reasoning efforts, service
tiers, default model, curated routing annotations, and `routing_stale`.

## `close_session`

`mode: "detach" | "archive" | "delete"` (default `detach`). Active turns are
interrupted first. `delete` requires `confirm: true` and permanently removes the
Codex thread. `detach` unloads it (still resumable); `archive` hides it from
default lists.

## Prompts

| Prompt | Purpose |
| --- | --- |
| `implement_task` | Bounded implementation with acceptance criteria and evidence |
| `review_code` | Demanding review with file:line findings |
| `debug_failure` | Reproduction, root cause, minimal fix, regression test |
| `verify_changes` | Independent verification; no edits |
| `solve_problem` | Constrained algorithm with complexity and proof sketch |

Prompts are thin wrappers over the tools; the host-native skills are the
durable path because MCP prompt support varies.

## Error codes

`invalid_input`, `workspace_not_allowed`, `workspace_not_found`,
`workspace_not_git`, `session_not_found`, `session_limit`, `turn_conflict`,
`turn_not_found`, `codex_not_installed`, `codex_unsupported`,
`codex_not_authenticated`, `codex_crashed`, `codex_rpc_error`, `approval_blocked`,
`timeout`, `cancelled`, `unsupported`, `internal`.

Errors include a hint where a concrete next action exists. The calling agent
should fix the input or environment, not retry blindly.
