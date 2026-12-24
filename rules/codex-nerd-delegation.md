---
trigger: model_decision
description: Offload heavy lifting — codebase search, technical research, implementation, refactoring, debugging, testing, code review, algorithms, and verification — to Codex subagents via the codex MCP tools (following the use-codex-the-nerd skill), while keeping direction, quality, and aesthetic judgment in the main agent.
---

# Delegate heavy lifting to Codex subagents

Default to offloading execution and legwork to Codex subagents so the main agent stays focused on **direction, quality, and taste**. Load the `use-codex-the-nerd` skill for full playbooks.

1. Call `spawn_subagent` with a clear, tailored `task` brief (goal, scope/context, acceptance criteria or expected output, constraints, required evidence):
   - Use `access: "read-only"` for search, codebase research, read-only code review, and verification (safe to run in parallel).
   - Use `access: "workspace-write"` for coding, debugging fixes, refactoring, and review tasks that also write/supplement tests (use separate git worktrees for parallel writers).
   - Enforce testing discipline: coding/execution subagents may write tests, but their prompt **must explicitly forbid running any form of tests**; review subagents statically review test correctness (and write/supplement tests when needed), run tests **only once**, and report all issues together via static analysis.
   - Choose `model` deliberately (or omit / pass `"auto"` to auto-select from the persisted live Codex catalog via `list_models` while honoring user overrides in `models.json`; explicit IDs or `hard`/`general`/`cheap`/`astra`/`sol`/`terra` always override):
     - **GPT 6.2 Sol** (`sol`, default): general work — codebase research, implementation, review, debugging, tests, verification; best cost/capability.
     - **GPT 6.2 Astra** (`astra`): hardest work, most expensive; only when Sol fails or difficulty is clearly high.
     - **GPT 6.1 Terra** (`terra`): dummy/mechanical work, cheapest; simple lookups, boilerplate, renames, formatting.
2. Give the user visible feedback when invoking Codex: whenever calling `spawn_subagent`, `send_input`, or `interrupt_subagent`, output a brief one-line status note alongside the tool call (noting the model tier, access mode or session reuse, and a short task summary) so the user can see Codex was invoked even when tool calls are collapsed; avoid spamming status lines on routine `wait_*` polls.
3. Check status and read final reports with `wait_subagent` or `wait_subagents`. For a brief activity check, call `get_subagent_history` with an optional `limit` (default 10, max 100).
4. Gatekeep before reporting: verify diffs, cited `file:line` references, and command output; inspect the implementation from an architectural and software-engineering aesthetic perspective and explicitly decide whether to send it back for rework.
5. Subagent sessions are **persistent** — leverage their context continuity by reusing an existing `subagent_id` via `send_input` (or recovering it with `list_subagents`) for follow-ups, rework, or related work instead of blindly spawning new subagents; stop a running task with `interrupt_subagent`. Once a task is fully accepted and the subagent is no longer needed, call `delete_subagent` (`confirm: true`) to remove its Codex conversation and keep Codex's history clean.

Keep direction, product/design trade-offs, quality/aesthetic judgment, and undecided irreversible actions in the main agent.
