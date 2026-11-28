import { buildTaskPrompt, modelRoutingTable } from "@codex-the-nerd/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const PROMPT_ARGS = {
  workspace: z
    .string()
    .optional()
    .describe("Project directory; defaults to the MCP workspace root."),
  task: z.string().describe("The precise assignment."),
  acceptance_criteria: z
    .string()
    .optional()
    .describe("Newline-separated checkable criteria that define done."),
  constraints: z.string().optional().describe("Newline-separated hard constraints."),
};

function promptText(args: {
  workspace?: string;
  task: string;
  acceptance_criteria?: string;
  constraints?: string;
  preset: string;
  emphasis: string;
}): string {
  const criteria = (args.acceptance_criteria ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const constraints = (args.constraints ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const assignment = buildTaskPrompt({
    task: args.task,
    ...(criteria.length ? { acceptanceCriteria: criteria } : {}),
    ...(constraints.length ? { constraints } : {}),
    preset: args.preset,
  });
  return `Delegate this assignment to a Codex nerd.

${args.workspace ? `Workspace: ${args.workspace}\n` : ""}Preset: ${args.preset}

1. Call codex_start_session with the workspace and preset="${args.preset}". Use model "sol" unless the task is clearly mechanical (use "terra") or genuinely hard (use "astra").
2. Call codex_send_task with:
${assignment
  .split("\n")
  .map((line) => `   ${line}`)
  .join("\n")}
3. Call codex_wait_for_turn. If it returns running, call it again after inspecting progress. Do not assume success on timeout.
4. Verify the claimed evidence yourself before reporting back. Read get_changes for the actual diff.

${args.emphasis}

Model routing:
${modelRoutingTable()}`;
}

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "implement_task",
    {
      title: "Implement a precise task",
      description:
        "Delegate a bounded implementation with acceptance criteria and require a RESULT/CHANGES/EVIDENCE report.",
      argsSchema: PROMPT_ARGS,
    },
    (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: promptText({
              ...args,
              preset: "implement",
              emphasis:
                "Require the smallest coherent diff, relevant tests/build run, and no unrelated refactoring.",
            }),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "review_code",
    {
      title: "Review a diff",
      description:
        "Delegate a demanding code review with concrete file:line findings, severity, and evidence; no edits.",
      argsSchema: PROMPT_ARGS,
    },
    (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: promptText({
              ...args,
              preset: "review",
              emphasis:
                "Require findings ordered by severity, file:line references, the failure scenario, and a suggested fix. Refuse vague style opinions.",
            }),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "debug_failure",
    {
      title: "Debug a reproducible failure",
      description:
        "Delegate root-cause analysis and a minimal fix with a regression test and evidence.",
      argsSchema: PROMPT_ARGS,
    },
    (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: promptText({
              ...args,
              preset: "debug",
              emphasis:
                "Require a reproduction first, a stated root cause, a minimal fix, and proof that the failing case now passes.",
            }),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "verify_changes",
    {
      title: "Verify a claim or change",
      description:
        "Independent verification: re-run commands, inspect artifacts, report pass/fail with raw evidence.",
      argsSchema: PROMPT_ARGS,
    },
    (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: promptText({
              ...args,
              preset: "verify",
              emphasis:
                "The nerd must not modify code. It must independently rerun the verification and quote raw evidence, not trust summaries.",
            }),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "solve_problem",
    {
      title: "Solve a constrained algorithm problem",
      description:
        "Delegate an algorithmic solution with constraints, complexity analysis, proof sketch, and validation.",
      argsSchema: PROMPT_ARGS,
    },
    (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: promptText({
              ...args,
              preset: "algorithm",
              emphasis:
                "Use Astra when the problem is genuinely hard. Require approach, complexity, implementation, edge-case validation, and a proof sketch.",
            }),
          },
        },
      ],
    }),
  );
}
