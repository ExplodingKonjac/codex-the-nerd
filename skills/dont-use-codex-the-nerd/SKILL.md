---
name: dont-use-codex-the-nerd
description: Execute the current task directly in the main agent without invoking or delegating to Codex subagents.
---

# Don't use codex-the-nerd

Handle this task **entirely in the main agent**. Do **not** invoke or delegate to Codex subagents.

## Rules

1. **No Codex subagents**: Do not call any `codex-the-nerd` / `codex` MCP tools (`spawn_subagent`, `send_input`, `wait_subagent`, `wait_subagents`, `get_subagent_history`, `interrupt_subagent`, `delete_subagent`, `list_subagents`) for this task.
2. **Override default delegation**: Even if a workspace or plugin rule (such as `codex-nerd-delegation`) normally tells you to offload heavy lifting to Codex subagents, keep all work in the main agent for this task.
3. **Use native tools directly**: Perform search, research, file reading/editing, command execution, testing, and verification directly with the main agent's own tools.
