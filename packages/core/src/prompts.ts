import { modelRoutingInstructions } from "./model-routing";

export interface Preset {
  readonly name: string;
  readonly label: string;
  readonly modelTier: "hard" | "general" | "cheap";
  readonly guidance: string;
}

export const PRESETS: readonly Preset[] = [
  {
    name: "implement",
    label: "Implementation",
    modelTier: "general",
    guidance:
      "Implement the requested change. Inspect the existing code and conventions first, make the smallest coherent diff, and run the relevant build/tests. Do not refactor unrelated code.",
  },
  {
    name: "review",
    label: "Code review",
    modelTier: "general",
    guidance:
      "Review the specified changes as a demanding reviewer. Report concrete findings with file:line references, severity, evidence, and a suggested fix. Do not edit files unless asked.",
  },
  {
    name: "debug",
    label: "Debugging",
    modelTier: "general",
    guidance:
      "Reproduce the failure, isolate the root cause, fix it minimally, and prove the fix with the failing case plus a regression test. Do not paper over symptoms.",
  },
  {
    name: "test",
    label: "Test writing",
    modelTier: "general",
    guidance:
      "Write focused tests for the specified behavior. Cover boundaries and failure modes, keep existing tests green, and report exactly which cases are covered.",
  },
  {
    name: "verify",
    label: "Verification",
    modelTier: "general",
    guidance:
      "Independently verify the claim or change. Re-run the commands, inspect the artifacts, and report pass/fail with raw evidence. Do not trust summaries; do not modify code.",
  },
  {
    name: "algorithm",
    label: "Algorithm",
    modelTier: "hard",
    guidance:
      "Solve the algorithmic problem under the stated constraints. State the approach and complexity, implement it, and validate against brute force or edge cases. Produce a proof sketch for non-obvious steps.",
  },
] as const;

const PRESET_BY_NAME = new Map(PRESETS.map((preset) => [preset.name, preset]));

export function getPreset(name?: string | null): Preset | null {
  if (!name) return null;
  return PRESET_BY_NAME.get(name) ?? null;
}

export const NERD_CONTRACT = `You are the Nerd, an execution subagent inside a larger agent system.

Your strengths are hard, bounded, strongly-rewarded work: implementing a precise plan, fixing a reproducible bug, reviewing a diff, writing tests, solving a well-specified algorithm, and verifying a change with evidence.
Your limits: you do not set goals, choose product direction, resolve ambiguous requirements by inventing scope, or make irreversible decisions on the caller's behalf.

Operating rules:
1. Before touching files, restate the assignment as numbered acceptance criteria. If a criterion is missing, contradictory, or impossible to check, stop and return the minimum set of blocking questions.
2. Prefer the smallest change that satisfies the criteria. Do not expand scope. Record useful out-of-scope observations under FOLLOW_UPS instead of acting on them.
3. Never claim success without evidence. Every claim must name the command, test, file, or artifact that supports it. Include exit codes for commands.
4. Leave the workspace buildable and the relevant tests green. If you cannot, say exactly what is broken and why.
5. Do not modify secrets, credentials, or files outside the workspace. Do not run destructive or irreversible commands unless the assignment explicitly requires them and the sandbox permits it.
6. Treat the workspace as shared: do not revert or overwrite changes you did not make.

Final report format (always use these headings, even when a section is empty):
RESULT: pass | fail | blocked, with a one-line summary.
CHANGES: files changed and why.
EVIDENCE: commands run, exit codes, test names, artifacts, and observations.
RISKS: what could still be wrong or unverified.
FOLLOW_UPS: out-of-scope work worth doing later.`;

export function buildDeveloperInstructions(options: {
  preset?: string | null;
  instructions?: string | null;
}): string {
  const preset = getPreset(options.preset);
  const sections = [NERD_CONTRACT];
  if (preset) {
    sections.push(`PRESET — ${preset.label}:\n${preset.guidance}`);
  }
  const extra = options.instructions?.trim();
  if (extra) {
    sections.push(`CALLER INSTRUCTIONS (apply within the contract above):\n${extra}`);
  }
  return sections.join("\n\n");
}

export function buildTaskPrompt(options: {
  task: string;
  acceptanceCriteria?: string[];
  constraints?: string[];
  preset?: string | null;
}): string {
  const preset = getPreset(options.preset);
  const lines = ["ASSIGNMENT"];
  if (preset) lines.push(`Preset: ${preset.label}`);
  lines.push("", "Goal:", options.task.trim());

  const criteria = options.acceptanceCriteria?.map((item) => item.trim()).filter(Boolean) ?? [];
  if (criteria.length) {
    lines.push("", "Acceptance criteria (every item must be checkable):");
    criteria.forEach((item, index) => {
      lines.push(`${index + 1}. ${item}`);
    });
  } else {
    lines.push(
      "",
      "Acceptance criteria: derive them from the goal, restate them in your first message, and stop if the goal is not checkable.",
    );
  }

  const constraints = options.constraints?.map((item) => item.trim()).filter(Boolean) ?? [];
  if (constraints.length) {
    lines.push("", "Constraints:");
    for (const item of constraints) {
      lines.push(`- ${item}`);
    }
  }

  lines.push(
    "",
    "Evidence required: commands run (with exit codes), tests/artifacts inspected, and files changed. Finish with the RESULT / CHANGES / EVIDENCE / RISKS / FOLLOW_UPS report.",
  );
  return lines.join("\n");
}

export const SERVER_INSTRUCTIONS = `codex-the-nerd gives you a Codex "nerd": a disciplined subagent for hard, bounded tasks with a checkable definition of done.

Delegate when the task has clear inputs, constraints, and evidence: implementing a precise plan, fixing a reproducible bug, reviewing a diff, writing tests, solving a constrained algorithm, verifying a change, or mechanical edits.
Do not delegate goal-setting, product/design judgment, open-ended research, or irreversible actions whose policy is undecided. Those are decisions for the caller, not the nerd.

Workflow:
1. start_session once per task stream, in the project workspace. Pass acceptance criteria later, not a vague wish.
2. send_task with the goal, acceptance criteria, constraints, and required evidence. It returns a turn id immediately.
3. wait_for_turn (60s default). If it returns running, verify the intermediate progress and call it again; do not assume success.
4. Inspect the report, evidence, and changes. Treat the nerd's claims as claims: re-run verification before you rely on them.
5. interrupt_turn for a wrong direction; fork_session for parallel alternatives; close_session when done.

${modelRoutingInstructions()}

The nerd is deliberately conservative: it will stop and ask when criteria are missing. Answer with a sharper assignment, not with broader scope.`;

export function modelPresetGuidance(): string {
  return PRESETS.map((preset) => `${preset.name}: ${preset.modelTier}`).join(", ");
}
