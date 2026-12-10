# Subagent lifecycle

`spawn_subagent` starts a Codex conversation, registers a public `subagent_id`,
and runs its first task. Use `send_input` to continue the conversation,
`wait_subagent` to read the latest result, and `wait_subagents` to poll
multiple tasks together.

By default, subagent threads are created as **ephemeral** (`CODEX_NERD_EPHEMERAL_THREADS=1`),
so delegated tasks do not write rollouts or thread records into Codex's own
conversation history (`~/.codex`). Multi-turn `send_input`, steering,
interruption, and `get_subagent_history` all work in memory for the lifetime of
the MCP process, and final reports are saved in `subagents.sqlite` so they
remain readable after a restart. Set `CODEX_NERD_EPHEMERAL_THREADS=0` if you
want Codex to persist subagent threads on disk so `send_input` and
`get_subagent_history` can continue them across MCP restarts.

The SQLite database at `CODEX_NERD_STATE_DIR/subagents.sqlite` stores the ID,
Codex home, thread ID, canonical workspace, title, creation time, and latest
task snapshot. The default directory is `$XDG_STATE_HOME/codex-the-nerd` or
`~/.local/state/codex-the-nerd`. Keep `subagents.sqlite` (and Codex home when
running with `CODEX_NERD_EPHEMERAL_THREADS=0`) to retain access after a restart.

The process that started a running task controls steering and interruption.
Other MCP processes sharing the state directory can list IDs and check saved
status. After a restart, a positive wait can read the latest saved snapshot;
with `CODEX_NERD_EPHEMERAL_THREADS=0`, `send_input` can also continue a saved
conversation and `get_subagent_history` can read persisted history.

If Codex does not confirm a submission, wait on the same ID. The server checks
whether a new task appeared before accepting more input. If a submission stays
unconfirmed, restart the submitting MCP process and check the ID again.

Waiting and cancelling a wait leave tasks running. Use `interrupt_subagent`
to request interruption. When the MCP server shuts down, it attempts to
interrupt active tasks before closing its Codex process. Parallel tasks that
write should use separate worktrees.

See [the tool reference](tools.md) for input and response details and
[the upgrade guide](migration-0.4.md) for registering older conversations.
