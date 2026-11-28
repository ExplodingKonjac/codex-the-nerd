---
trigger: model_decision
description: When a task is hard but bounded and checkable, delegate it to the Codex nerd via the codex MCP tools instead of doing it inline. Use for implementation from a precise plan, code review, debugging with a reproduction, tests, constrained algorithms, and verification. Do not delegate goal-setting, product/design judgment, or ambiguous research.
---

# Delegate hard, bounded work to the Codex nerd

The nerd is a Codex subagent with a strict contract: restate acceptance criteria, make the smallest change, require evidence, and finish with `RESULT / CHANGES / EVIDENCE / RISKS / FOLLOW_UPS`.

Use the codex MCP tools:

1. `start_session` in the project workspace. Choose the model deliberately:
   - **GPT 6.2 Sol** (`sol`, default): general implementation, review, debugging, tests; best cost/capability.
   - **GPT 6.2 Astra** (`astra`): hardest work, most expensive; only when Sol fails or difficulty is clearly high.
   - **GPT 6.1 Terra** (`terra`): dummy/mechanical work, cheapest; boilerplate, renames, formatting.
2. `send_task` with a self-contained goal, checkable acceptance criteria, hard constraints, and required evidence.
3. `wait_for_turn`; on `running`, inspect progress and call again. Do not assume success.
4. Verify the claimed evidence yourself with `get_changes` and your own commands.
5. `interrupt_turn` on a wrong direction, `fork_session` for a parallel alternative, `close_session` when done.

Keep the nerd's scope narrow. If the task is really a decision, make the decision first, then hand over the execution.
