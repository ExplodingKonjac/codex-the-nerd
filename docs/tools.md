# MCP tools

Tool results expose durable `subagent_id` values. Tool names may carry a host-specific prefix.

| Tool | Inputs | Result |
| --- | --- | --- |
| `spawn_subagent` | `task`; optional `workspace`, `title`, `model`, `access` | ID and submission status. Put acceptance criteria and constraints in `task`. Use `read-only` for search, research, review, or verification, and `workspace-write` for edits. |
| `send_input` | `subagent_id`, `message`, optional `steer` | Starts a new task in the conversation. Use `steer: true` to change an active task. |
| `wait_subagent` | `subagent_id`, optional `timeout_seconds` | Latest state and the full final report when available. |
| `wait_subagents` | `subagent_ids`, optional `timeout_seconds` | Latest states and available final reports for 1–20 distinct IDs in input order. |
| `get_subagent_history` | Required `subagent_id` and `limit` (1–100), optional `cursor` | One page of saved messages, command records, and file changes, newest first. |
| `interrupt_subagent` | `subagent_id` | Reports whether interruption was requested. Check the resulting state with a wait tool. |
| `list_subagents` | optional `workspace`, `limit`, `cursor` | Finds registered tasks in the workspace and its subdirectories. Default page size 20. Pass `next_cursor` to continue. |

Single wait defaults to 30 seconds, subject to the configured maximum. Batch
wait defaults to zero. A zero-second wait reads the in-memory snapshot and
returns `unavailable` with code `timeout` if the process has no snapshot. Use a
positive timeout to read a saved result after reconnecting. All lookups in a
positive wait share the deadline. Batch wait returns when any task finishes,
the deadline expires, or there are no active tasks to wait for. Cancelling a
wait leaves the tasks running.

Wait takes its final report from the latest saved task snapshot. A terminal
task can have no `report`, for example if it was interrupted before sending
a final reply. Use `get_subagent_history` to inspect older tasks, commands,
command output, and file changes.

Supply `limit` on every history call. Pass `next_cursor` as `cursor` to
continue in the same MCP process. The limit bounds the underlying page of
Codex records, so a page can contain fewer public records and still have a
continuation cursor. Individual records preserve saved text and output.

If `spawn_subagent` returns `submission_failed` with an ID, the conversation
was registered. On `submission_uncertain`, wait with that ID before trying
to send another message. See [subagent lifecycle](sessions.md).

The `use-codex-the-nerd` skill describes delegation playbooks; task prompts are crafted freely by the calling agent. See [migration](migration-0.4.md) for tools replaced
in 0.4.0.
