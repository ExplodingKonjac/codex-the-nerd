---
name: delegate-implementation
description: Delegate a bounded implementation task to a Codex nerd when the goal and a checkable definition of done are clear. Use for precise plans, small features, and mechanical changes; not for product decisions or vague exploration.
---

# Delegate an implementation task

Use this when you can state the change and how to prove it. The nerd is strong at executing a precise plan and weak at deciding what the plan should be.

1. Call `spawn_subagent` with the project workspace and assignment. Choose the model:
   - **Sol** (`sol`) for normal implementation; the default.
   - **Terra** (`terra`) for mechanical work: boilerplate, renames, formatting, simple test scaffolding.
   - **Astra** (`astra`) only for genuinely hard implementation or after Sol fails.
2. Include these details in `task`:
   - the goal in one or two sentences;
   - 2–6 checkable acceptance criteria;
   - hard constraints (files not to touch, APIs, style, performance);
   - the evidence you expect (tests, build, reproduction).
3. Call `wait_subagent` with the returned ID. Use `wait_subagents` when tracking several tasks.
4. Inspect the workspace diff and re-run the key checks. Continue with `send_input` when needed.

Claude Code exposes these tools with the `mcp__plugin_codex-nerd_codex__` prefix. OpenCode exposes `codex_spawn_subagent`, etc.
