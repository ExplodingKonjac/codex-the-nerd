---
name: delegate-implementation
description: Delegate a bounded implementation task to a Codex nerd when the goal and a checkable definition of done are clear. Use for precise plans, small features, and mechanical changes; not for product decisions or vague exploration.
---

# Delegate an implementation task

Use this when you can state the change and how to prove it. The nerd is strong at executing a precise plan and weak at deciding what the plan should be.

1. Call the codex MCP `start_session` tool with the project workspace. Choose the model:
   - **Sol** (`sol`) for normal implementation; the default.
   - **Terra** (`terra`) for mechanical work: boilerplate, renames, formatting, simple test scaffolding.
   - **Astra** (`astra`) only for genuinely hard implementation or after Sol fails.
2. Call `send_task` with:
   - the goal in one or two sentences;
   - 2–6 checkable acceptance criteria;
   - hard constraints (files not to touch, APIs, style, performance);
   - the evidence you expect (tests, build, reproduction).
3. Call `wait_for_turn` (60s default). If it returns `running`, inspect progress and call again. Do not assume success on timeout.
4. Verify the claim: read `get_changes`, re-run the key test/build yourself, and compare the result with what the report says.
5. Keep the session for follow-ups, or call `close_session` with `detach` when finished.

Claude Code exposes these tools with the `mcp__plugin_codex-nerd_codex__` prefix; OpenCode exposes `codex_start_session`, etc. Use the names shown by your client.
