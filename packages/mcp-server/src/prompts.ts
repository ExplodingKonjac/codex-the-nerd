import { buildTaskPrompt } from "@codex-the-nerd/core";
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
  emphasis: string;
  readOnly?: boolean;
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
  });
  const workspaceLine = args.workspace ? `Workspace: ${args.workspace}\n\n` : "";
  return `Delegate this assignment to a Codex subagent.

${workspaceLine}1. Call spawn_subagent${args.readOnly ? ' with access "read-only"' : ""}. Use model "sol" unless the task is clearly mechanical (use "terra") or genuinely hard (use "astra"). Pass this as task:
${assignment
  .split("\n")
  .map((line) => `   ${line}`)
  .join("\n")}
2. Call wait_subagent with the returned subagent_id. If it returns running, inspect progress and call it again.
3. Verify the result before reporting back. Inspect the workspace diff and re-run the key commands.

${args.emphasis}`;
}

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "implement_task",
    {
      title: "Implement a precise task",
      description:
        "Delegate a bounded implementation with checkable acceptance criteria and a clear definition of done.",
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
              emphasis:
                "Ask for the smallest coherent diff, the relevant tests/build, and no unrelated refactoring.",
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
              readOnly: true,
              emphasis:
                "Ask for findings ordered by severity, file:line references, the failure scenario, and a suggested fix. Refuse vague style opinions.",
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
              emphasis:
                "Ask for a reproduction first, a stated root cause, a minimal fix, and proof that the failing case now passes.",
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
              readOnly: true,
              emphasis:
                "Ask for pass, fail, or blocked, with commands and exit codes. Re-run the important checks yourself.",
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
              emphasis:
                "Use Astra when the problem is genuinely hard. Ask for approach, complexity, implementation, edge-case validation, and a proof sketch.",
            }),
          },
        },
      ],
    }),
  );
}
