import { modelRoutingInstructions } from "./model-routing";

export const SERVER_INSTRUCTIONS = `codex-the-nerd gives you Codex subagents for all execution heavy lifting: codebase search, technical research, implementing features and refactors, fixing bugs, reviewing diffs, writing tests, solving algorithms, and verifying claims.

Workflow:
1. Call spawn_subagent with a clear, tailored task brief (goal, scope, acceptance criteria or expected output, constraints, and evidence you expect). Use access="read-only" for search, research, review, and verification (safe to parallelize); use access="workspace-write" for edits.
2. Keep the returned subagent_id. Call wait_subagent or wait_subagents for status and final reports. Call get_subagent_history for a brief activity summary of recent commands, touched files, tool calls, and short message previews, with an optional limit (default 10, max 100).
3. Gatekeep the result: inspect diffs, cited file:line references, and command evidence; evaluate quality and taste before accepting.
4. Use send_input to continue or refine a task, interrupt_subagent to stop it, list_subagents to recover saved IDs, and delete_subagent (with confirm=true) to clean up finished subagents you no longer need so they do not clutter Codex's conversation history. Use separate worktrees for parallel writers.

${modelRoutingInstructions()}

Offload legwork and execution to Codex subagents. Keep direction, product and architectural trade-offs, quality and aesthetic judgment, and undecided irreversible actions for yourself.`;
