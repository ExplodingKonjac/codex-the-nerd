import {
  type Logger,
  MAX_BATCH,
  type NerdConfig,
  publicError,
  type SubagentManager,
} from "@codex-the-nerd/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const nonBlankText = z
  .string()
  .min(1)
  .max(50_000)
  .refine((value) => value.trim().length > 0, "Must not be blank.");
const id = z.string().min(1).max(100).describe("ID returned by spawn_subagent or list_subagents.");
const workspace = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe("Project directory. Defaults to the host workspace.");
const errorShape = z.object({ code: z.string(), message: z.string() });
const statusShape = {
  subagent_id: id,
  state: z.enum([
    "idle",
    "running",
    "completed",
    "failed",
    "interrupted",
    "unavailable",
    "cancelled",
  ]),
  progress: z.string().optional(),
  error: errorShape.optional(),
};
const status = z.object(statusShape);
const readonly = { readOnlyHint: true, idempotentHint: true };
const writes = { readOnlyHint: false, destructiveHint: true, idempotentHint: false };

function result(data: Record<string, unknown>, text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent: data,
    ...(isError ? { isError: true } : {}),
  };
}

function renderStatus(entry: z.infer<typeof status>): string {
  const detail = entry.error?.message ?? entry.progress;
  return `${entry.subagent_id} ${entry.state}${detail ? ` — ${detail}` : ""}`;
}

export function registerTools({
  server,
  manager,
  config,
  logger,
}: {
  server: McpServer;
  manager: SubagentManager;
  config: NerdConfig;
  logger: Logger;
}): void {
  async function respond<T extends Record<string, unknown>>(
    operation: () => Promise<T>,
    render: (data: T) => string,
  ) {
    try {
      const data = await operation();
      return result(data, render(data));
    } catch (error) {
      const safe = publicError(error);
      logger.warn("subagent tool failed", { code: safe.code, error: String(error) });
      return result({ error: safe }, `${safe.code} — ${safe.message}`, true);
    }
  }

  server.registerTool(
    "spawn_subagent",
    {
      description:
        "Start a delegated Codex task and return a reusable subagent ID. Put the goal, constraints, and checks in task.",
      inputSchema: {
        task: nonBlankText,
        workspace,
        title: z.string().trim().min(1).max(120).optional(),
        model: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Exact model ID or alias astra, sol, or terra."),
        access: z.enum(["read-only", "workspace-write"]).default("workspace-write"),
      },
      outputSchema: {
        ...statusShape,
        state: z.enum(["running", "submission_failed"]),
        warnings: z.array(z.string()),
      },
      annotations: writes,
    },
    (args) =>
      respond(
        () => manager.spawn(args),
        (data) =>
          [
            `${data.subagent_id} ${data.state}${data.error ? ` — ${data.error.message}` : ""}`,
            ...data.warnings,
          ].join("\n"),
      ),
  );

  server.registerTool(
    "send_input",
    {
      description:
        "Continue a subagent conversation. Set steer to true only when you intend to change a running task.",
      inputSchema: {
        subagent_id: id,
        message: nonBlankText,
        steer: z.boolean().default(false),
      },
      outputSchema: statusShape,
      annotations: writes,
    },
    (args) => respond(() => manager.send(args.subagent_id, args.message, args.steer), renderStatus),
  );

  const timeout = z.number().int().min(0).max(config.waitMaxSeconds);
  server.registerTool(
    "wait_subagent",
    {
      description:
        "Wait for the latest subagent task and read its report. Use timeout_seconds=0 to check immediately. A running task can be queried again.",
      inputSchema: {
        subagent_id: id,
        timeout_seconds: timeout.default(Math.min(30, config.waitMaxSeconds)),
        detail: z.enum(["report", "evidence"]).default("report"),
      },
      outputSchema: {
        ...statusShape,
        report: z.string().optional(),
        changed_files: z.array(z.string()).optional(),
        commands: z
          .array(
            z.object({ command: z.string(), exit_code: z.number().nullable(), status: z.string() }),
          )
          .optional(),
        truncated: z.array(z.string()).optional(),
      },
      annotations: readonly,
    },
    (args, extra) =>
      respond(
        () =>
          manager.wait(args.subagent_id, {
            timeout: args.timeout_seconds,
            signal: extra.signal,
            evidence: args.detail === "evidence",
          }),
        (data) => {
          const lines = [renderStatus(data)];
          if (data.report) lines.push("", data.report);
          if (data.changed_files?.length)
            lines.push("", "Changed files", ...data.changed_files.map((file) => `- ${file}`));
          if (data.commands?.length)
            lines.push(
              "",
              "Command evidence",
              ...data.commands.map(
                (entry) =>
                  `- ${entry.command} (${entry.status}, exit ${entry.exit_code ?? "unknown"})`,
              ),
            );
          if (data.truncated?.length)
            lines.push("", `Incomplete fields — ${data.truncated.join(", ")}`);
          return lines.join("\n");
        },
      ),
  );

  server.registerTool(
    "wait_subagents",
    {
      description:
        "Poll up to 20 subagents in input order. A positive timeout waits until any task finishes or the shared deadline expires. Use wait_subagent for reports.",
      inputSchema: {
        subagent_ids: z.array(id).min(1).max(MAX_BATCH),
        timeout_seconds: timeout.default(0),
      },
      outputSchema: { results: z.array(status) },
      annotations: readonly,
    },
    (args, extra) =>
      respond(
        () =>
          manager.waitMany(args.subagent_ids, {
            timeout: args.timeout_seconds,
            signal: extra.signal,
          }),
        ({ results }) => results.map(renderStatus).join("\n"),
      ),
  );

  server.registerTool(
    "interrupt_subagent",
    {
      description:
        "Request interruption of the subagent's running task. Wait on the same ID to confirm it stopped.",
      inputSchema: { subagent_id: id },
      outputSchema: { ...statusShape, interrupt_requested: z.boolean() },
      annotations: writes,
    },
    (args) =>
      respond(
        () => manager.interrupt(args.subagent_id),
        (data) =>
          [renderStatus(data), data.interrupt_requested ? "Interruption requested." : ""]
            .filter(Boolean)
            .join("\n"),
      ),
  );

  server.registerTool(
    "list_subagents",
    {
      description:
        "Find saved subagents in a workspace and its subdirectories. Pass next_cursor as cursor for the next page.",
      inputSchema: {
        workspace,
        limit: z.number().int().min(1).max(100).default(20),
        cursor: z.string().max(8192).optional(),
      },
      outputSchema: {
        subagents: z.array(
          z.object({
            subagent_id: id,
            title: z.string().nullable(),
            workspace: z.string(),
            created_at: z.string(),
          }),
        ),
        next_cursor: z.string().nullable(),
      },
      annotations: readonly,
    },
    (args) =>
      respond(
        () => manager.list(args.workspace, args.limit, args.cursor),
        (data) =>
          [
            ...data.subagents.map(
              (entry) =>
                `${entry.subagent_id} · ${entry.title ?? "Untitled"} · ${entry.workspace} · ${entry.created_at}`,
            ),
            ...(data.next_cursor ? [`Next cursor — ${data.next_cursor}`] : []),
          ].join("\n") || "No subagents in this workspace.",
      ),
  );
}
