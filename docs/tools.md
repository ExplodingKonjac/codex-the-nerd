# MCP tools

Tool results expose durable `subagent_id` values. Tool names may carry a host-specific prefix.

| Tool | Inputs | Result |
| --- | --- | --- |
| `spawn_subagent` | `task`; optional `workspace`, `title`, `model`, `access` | ID and submission status. Put acceptance criteria and constraints in `task`. Use `read-only` for search, research, review, or verification, and `workspace-write` for edits. |
| `send_input` | `subagent_id`, `message`, optional `steer` | Starts a new task in the conversation. Use `steer: true` to change an active task. |
| `wait_subagent` | `subagent_id`, optional `timeout_seconds` | Latest state and the full final report when available. |
| `wait_subagents` | `subagent_ids`, optional `timeout_seconds` | Latest states and available final reports for 1–20 distinct IDs in input order. |
| `get_subagent_history` | `subagent_id`, optional `limit` (default 10, max 100) and `cursor` | Brief activity summary with message previews, commands, touched files, and tool calls, newest first. |
| `interrupt_subagent` | `subagent_id` | Reports whether interruption was requested. Check the resulting state with a wait tool. |
| `delete_subagent` | `subagent_id`, `confirm` (`true`) | Permanently deletes the subagent's Codex conversation and local registration once it is no longer needed. |
| `list_subagents` | optional `workspace`, `limit`, `cursor` | Finds registered tasks in the workspace and its subdirectories. Default page size 20. Pass `next_cursor` to continue. |
| `list_models` | optional `refresh` (`false`) | Lists accessible Codex models with analyzed capability profiles, active tier mapping, routing mode, `default_model` (or `null` if all are disabled), and `models.json` path. Cold calls or `refresh: true` may update `models.json` and run ephemeral analysis for unknown models. |

Single wait defaults to 30 seconds, subject to the configured maximum. Batch
wait defaults to zero. A zero-second wait reads the in-memory snapshot and
returns `unavailable` with code `timeout` if the process has no snapshot. Use a
positive timeout to read a saved result after reconnecting. All lookups in a
positive wait share the deadline. Batch wait returns when any task finishes,
the deadline expires, or there are no active tasks to wait for. Cancelling a
wait leaves the tasks running.

Wait takes its final report from the latest saved task snapshot. A terminal
task can have no `report`, for example if it was interrupted before sending
a final reply. Use `get_subagent_history` for a quick check of recent activity.
Each entry has a `type`, a short `summary`, and a `status` when applicable.
The text response shows one entry per line. Command summaries include the exit
code when known and omit stdout and stderr. File changes list up to five
paths and omit diffs. Entries omit timestamps.

The optional `limit` defaults to 10 and accepts integers from 1 to 100.
Pass `next_cursor` as `cursor` to read older activity in the same MCP process.
The limit bounds the underlying page of Codex records, so a page can contain
fewer public entries and still have a continuation cursor.

If `spawn_subagent` returns `submission_failed` with an ID, the conversation
was registered. On `submission_uncertain`, wait with that ID before trying
to send another message. See [subagent lifecycle](sessions.md).

The `use-codex-the-nerd` skill describes delegation playbooks; task prompts are crafted freely by the calling agent. See [migration](migration-0.4.md) for tools replaced
in 0.4.0.
