# MCP tools

Tool results expose durable `subagent_id` values. Tool names may carry a host-specific prefix.

| Tool | Inputs | Result |
| --- | --- | --- |
| `spawn_subagent` | `task`; optional `workspace`, `title`, `model`, `access` | ID and submission status. Put acceptance criteria and constraints in `task`. Use `read-only` for search, research, review, or verification, and `workspace-write` for edits. |
| `send_input` | `subagent_id`, `message`, optional `steer` | Starts a new task in the conversation. Use `steer: true` to change an active task. |
| `wait_subagent` | `subagent_id`, optional `timeout_seconds`, `detail` | Latest state and progress, or a terminal report with files and command evidence. |
| `wait_subagents` | `subagent_ids`, optional `timeout_seconds` | Status for 1–20 distinct IDs in input order. Fetch reports separately. |
| `interrupt_subagent` | `subagent_id` | Reports whether interruption was requested. Check the resulting state with a wait tool. |
| `list_subagents` | optional `workspace`, `limit`, `cursor` | Finds registered tasks in the workspace and its subdirectories. Default page size 20. Pass `next_cursor` to continue. |

Single wait defaults to 30 seconds. Batch wait defaults to immediate polling.
Use `timeout_seconds: 0` to poll. A positive batch timeout returns the whole
batch when any task finishes or the shared wait expires. An unknown or missing
subagent appears as `unavailable` in its own result. Cancelling a wait leaves
the tasks running.

Use `detail: "evidence"` to see up to 20 commands with failed commands first.
The default returns up to five failed commands, up to 50 changed paths, and
up to 8,000 characters of the report. `truncated` lists incomplete fields and
`history` indicates incomplete item retrieval. Verify claimed results in the
workspace before relying on them.

If `spawn_subagent` returns `submission_failed` with an ID, the conversation
was registered. On `submission_uncertain`, wait with that ID before trying
to send another message. See [subagent lifecycle](sessions.md).

The `use-codex-the-nerd` skill describes delegation playbooks; task prompts are crafted freely by the calling agent. See [migration](migration-0.4.md) for tools replaced
in 0.4.0.
