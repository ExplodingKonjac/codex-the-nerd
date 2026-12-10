# Subagent lifecycle

`spawn_subagent` creates a persistent Codex conversation, registers a public
`subagent_id`, and starts its first task. Use `send_input` to continue the
conversation, `wait_subagent` to read the latest result, and `wait_subagents`
to poll multiple tasks together.

The SQLite database at `CODEX_NERD_STATE_DIR/subagents.sqlite` stores the ID,
Codex home, thread ID, canonical workspace, title, creation time, and latest
task snapshot. The default directory is `$XDG_STATE_HOME/codex-the-nerd` or
`~/.local/state/codex-the-nerd`. Codex stores conversation and command history.
Keep both the database and Codex home to retain access after a restart.

The process that started a running task controls steering and interruption.
Other MCP processes sharing the state directory can list IDs and check saved
status. After a restart, a positive wait can read the latest saved snapshot,
and `send_input` can continue a saved conversation. Use `get_subagent_history`
to preview activity even for conversations saved before task snapshots.

If Codex does not confirm a submission, wait on the same ID. The server checks
whether a new task appeared before accepting more input. If a submission stays
unconfirmed, restart the submitting MCP process and check the ID again.

Waiting and cancelling a wait leave tasks running. Use `interrupt_subagent`
to request interruption. Use `delete_subagent` (`confirm: true`) once a
subagent is no longer needed to delete its Codex conversation and local
record and keep Codex's history clean. When the MCP server shuts down, it
attempts to interrupt active tasks before closing its Codex process. Parallel
tasks that write should use separate worktrees.

See [the tool reference](tools.md) for input and response details and
[the upgrade guide](migration-0.4.md) for registering older conversations.
