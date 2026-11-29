---
trigger: model_decision
description: When a task is hard but bounded and checkable, delegate it to the Codex nerd via the codex MCP tools instead of doing it inline. Use for implementation from a precise plan, code review, debugging with a reproduction, tests, constrained algorithms, and verification. Do not delegate goal-setting, product/design judgment, or ambiguous research.
---

# Delegate hard, bounded work to the Codex nerd

Put the goal, acceptance criteria, constraints, and the evidence you expect into the assignment itself.

Use the codex MCP tools:

1. Call `spawn_subagent` in the project workspace. Choose the model deliberately:
   - **GPT 6.2 Sol** (`sol`, default): general implementation, review, debugging, tests; best cost/capability.
   - **GPT 6.2 Astra** (`astra`): hardest work, most expensive; only when Sol fails or difficulty is clearly high.
   - **GPT 6.1 Terra** (`terra`): dummy/mechanical work, cheapest; boilerplate, renames, formatting.
2. Include the goal, acceptance criteria, constraints, and required evidence in `task`.
3. Use `wait_subagent` for reports and `wait_subagents` to poll several IDs.
4. Verify the report using the workspace diff and your own commands.
5. Continue with `send_input` or stop a running task with `interrupt_subagent`.

Keep the nerd's scope narrow. If the task is really a decision, make the decision first, then hand over the execution.
