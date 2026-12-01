import { modelRoutingInstructions } from "./model-routing";

export function buildTaskPrompt(options: {
  task: string;
  acceptanceCriteria?: string[];
  constraints?: string[];
}): string {
  const lines = ["ASSIGNMENT", "", "Goal:", options.task.trim()];

  const criteria = options.acceptanceCriteria?.map((item) => item.trim()).filter(Boolean) ?? [];
  if (criteria.length) {
    lines.push("", "Acceptance criteria:");
    criteria.forEach((item, index) => {
      lines.push(`${index + 1}. ${item}`);
    });
  }

  const constraints = options.constraints?.map((item) => item.trim()).filter(Boolean) ?? [];
  if (constraints.length) {
    lines.push("", "Constraints:");
    for (const item of constraints) {
      lines.push(`- ${item}`);
    }
  }

  return lines.join("\n");
}

export const SERVER_INSTRUCTIONS = `codex-the-nerd gives you Codex subagents for all execution heavy lifting: codebase search, technical research, implementing features and refactors, fixing bugs, reviewing diffs, writing tests, solving algorithms, and verifying claims.

Workflow:
1. Call spawn_subagent with a clear, tailored task brief (goal, scope, acceptance criteria or expected output, constraints, and evidence you expect). Use access="read-only" for search, research, review, and verification (safe to parallelize); use access="workspace-write" for edits.
2. Keep the returned subagent_id. Call wait_subagent for the report (detail="evidence" for command proof) or wait_subagents to poll several tasks together.
3. Gatekeep the result: inspect diffs, cited file:line references, and command evidence; evaluate quality and taste before accepting.
4. Use send_input to continue or refine a task, interrupt_subagent to stop it, and list_subagents to recover saved IDs. Use separate worktrees for parallel writers.

${modelRoutingInstructions()}

Offload legwork and execution to Codex subagents. Keep direction, product and architectural trade-offs, quality and aesthetic judgment, and undecided irreversible actions for yourself.`;
