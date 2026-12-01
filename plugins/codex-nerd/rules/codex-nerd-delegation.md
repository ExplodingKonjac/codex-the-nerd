---
trigger: model_decision
description: Offload heavy lifting — codebase search, technical research, implementation, refactoring, debugging, testing, code review, algorithms, and verification — to Codex subagents via the codex MCP tools (following the use-codex-the-nerd skill), while keeping direction, quality, and aesthetic judgment in the main agent.
---

# Delegate heavy lifting to Codex subagents

Default to offloading execution and legwork to Codex subagents so the main agent stays focused on **direction, quality, and taste**. Load the `use-codex-the-nerd` skill for full playbooks.

1. Call `spawn_subagent` with a clear, tailored `task` brief (goal, scope/context, acceptance criteria or expected output, constraints, required evidence):
   - Use `access: "read-only"` for search, codebase research, code review, and verification (safe to run in parallel).
   - Use `access: "workspace-write"` for coding, debugging fixes, refactoring, and tests (use separate git worktrees for parallel writers).
   - Choose `model` deliberately:
     - **GPT 6.2 Sol** (`sol`, default): general work — codebase research, implementation, review, debugging, tests, verification; best cost/capability.
     - **GPT 6.2 Astra** (`astra`): hardest work, most expensive; only when Sol fails or difficulty is clearly high.
     - **GPT 6.1 Terra** (`terra`): dummy/mechanical work, cheapest; simple lookups, boilerplate, renames, formatting.
2. Track progress and read results with `wait_subagent` (`detail: "evidence"` for command proof) or `wait_subagents` for batches.
3. Gatekeep before reporting: verify diffs, cited `file:line` references, and command output; evaluate simplicity and taste.
4. Reuse the same `subagent_id` via `send_input` for follow-ups or taste/quality refinements, or stop a running task with `interrupt_subagent`.

Keep direction, product/design trade-offs, quality/aesthetic judgment, and undecided irreversible actions in the main agent.
