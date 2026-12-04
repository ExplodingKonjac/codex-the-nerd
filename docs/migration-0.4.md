# Upgrade to 0.4.0

Install Node.js 22.13 or later on the host’s PATH and update the plugin.
The MCP surface changes in this release. Reload the plugin and update scripts
to use the new tools and `subagent_id`.

| 0.3.x | Current plugin |
| --- | --- |
| `start_session` + `send_task` | `spawn_subagent` with the entire task |
| Follow-up `send_task` | `send_input` with `subagent_id` and `message` |
| `get_session`, `wait_for_turn` | `wait_subagent`, with `timeout_seconds: 0` for a cached status check |
| Repeated status checks | One `wait_subagents` call with several IDs |
| `list_sessions` | `list_subagents` lists the plugin registry only |
| `interrupt_turn` | `interrupt_subagent` |
| `get_changes`, `get_transcript` | Use `get_subagent_history` with an explicit `limit` in the current plugin to page through saved messages, commands, and file changes. |
| `review_changes` | Delegate review with `spawn_subagent(access: "read-only")`. Native review is available in Codex. |
| `fork_session`, `close_session` | Manage conversations in Codex. Use separate worktrees for parallel writing tasks. |
| `list_models` | Use `doctor` for catalog checks. Choose `astra`, `sol`, `terra`, or an exact ID when spawning. |

To register eligible 0.3.x conversations, run the bundled migration with
the same `CODEX_HOME` and `CODEX_NERD_STATE_DIR` as your MCP host.

```bash
node plugins/codex-nerd/server/index.js migrate
```

Migration imports unarchived, persisted app-server conversations marked as
created by this plugin. Running it twice preserves assigned IDs. Older forks
without that marker and conversations from other clients remain in Codex.
After migration, use `list_subagents` in the project workspace to retrieve IDs.
