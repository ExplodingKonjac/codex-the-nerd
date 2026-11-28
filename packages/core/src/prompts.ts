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
1. start_session once per task stream, in the project workspace.
2. send_task with the goal, acceptance criteria, constraints, and the evidence you expect. It returns a turn id immediately.
3. wait_for_turn (60s default). If it returns running, inspect the intermediate progress and call it again; do not assume success.
4. Inspect the report, evidence, and changes. Treat the subagent's claims as claims: re-run verification before you rely on them.
5. interrupt_turn for a wrong direction; fork_session for parallel alternatives; close_session when done.

${modelRoutingInstructions()}

Delegate work that has clear inputs, constraints, and a checkable definition of done. Keep goal-setting, product and design judgment, open-ended research, and undecided irreversible actions for yourself.`;
