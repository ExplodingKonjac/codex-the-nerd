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

export const SERVER_INSTRUCTIONS = `codex-the-nerd gives you a Codex subagent for hard, bounded tasks: implementing a precise plan, fixing a reproducible bug, reviewing a diff, writing tests, solving a constrained algorithm, or verifying a change.

Workflow:
1. Call spawn_subagent with the goal, acceptance criteria, constraints, and evidence you expect. Use read-only access for review and verification.
2. Keep the returned subagent_id. Call wait_subagent for the report or wait_subagents to poll several tasks together.
3. Inspect the report and command evidence. Verify claims yourself and check the workspace diff.
4. Use send_input to continue a task, interrupt_subagent to stop it, and list_subagents to recover saved IDs. Use separate worktrees for parallel writers.

${modelRoutingInstructions()}

Delegate work that has clear inputs, constraints, and a checkable definition of done. Keep goal-setting, product and design judgment, open-ended research, and undecided irreversible actions for yourself.`;
