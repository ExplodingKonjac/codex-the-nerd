import {
  HISTORY_DEFAULT,
  HISTORY_MAX,
  type Logger,
  MAX_BATCH,
  type NerdConfig,
  type PublicModelCatalog,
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
  error: errorShape.optional(),
};
const status = z.object(statusShape);
const waitShape = { ...statusShape, report: z.string().optional() };
const historyItem = z.object({
  type: z.enum([
    "user_message",
    "agent_message",
    "review_result",
    "command",
    "file_change",
    "mcp_tool_call",
    "web_search",
    "plan",
  ]),
  summary: z.string(),
  status: z.string().optional(),
});
const readonly = { readOnlyHint: true, idempotentHint: true };
const writes = { readOnlyHint: false, destructiveHint: true, idempotentHint: false };

function result(data: Record<string, unknown>, text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    ...(isError ? { isError: true } : { structuredContent: data }),
  };
}

function renderStatus(entry: z.infer<typeof status>): string {
  const detail = entry.error?.message;
  return `${entry.subagent_id} ${entry.state}${detail ? ` — ${detail}` : ""}`;
}

function renderReport(entry: z.infer<z.ZodObject<typeof waitShape>>): string {
  return entry.report === undefined
    ? renderStatus(entry)
    : `${renderStatus(entry)}\n\n${entry.report}`;
}

function renderHistory(data: {
  items: Array<z.infer<typeof historyItem>>;
  next_cursor: string | null;
}): string {
  const lines = data.items.map((item) => {
    const tag = item.status ? `${item.type}:${item.status}` : item.type;
    return `[${tag}] ${item.summary}`;
  });
  if (data.next_cursor) lines.push(`Next cursor — ${data.next_cursor}`);
  return lines.join("\n") || "No activity recorded.";
}

function renderModelCatalog(data: PublicModelCatalog): string {
  const lines = [
    `Config: ${data.config_path}`,
    `Mode: ${data.mode} (default: ${data.default_model ?? "none"})`,
    `Tiers: hard=${data.tier_mapping.hard ?? "none"}, general=${data.tier_mapping.general ?? "none"}, cheap=${data.tier_mapping.cheap ?? "none"}`,
    `Fetched: ${data.fetched_at ?? "never"}${data.refreshed ? " (refreshed)" : ""}`,
  ];
  if (data.warning) lines.push(`Warning: ${data.warning}`);
  if (data.models.length === 0) {
    lines.push("No accessible models reported.");
    return lines.join("\n");
  }
  lines.push("");
  for (const model of data.models) {
    const flags = [
      model.is_default ? "default" : null,
      model.disabled ? "disabled" : null,
      `source:${model.source}`,
      `confidence:${model.confidence}`,
    ].filter(Boolean);
    lines.push(
      `- ${model.id} (${model.display_name}) [${model.tier}/${model.cost}] ${flags.join(" ")}`,
    );
    if (model.capabilities.length > 0) {
      lines.push(`  capabilities: ${model.capabilities.join(", ")}`);
    }
  }
  return lines.join("\n");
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
          .describe(
            "Exact model ID, tier alias (hard, general, cheap, astra, sol, terra), or 'auto'. Omit or pass 'auto' to auto-select from the analyzed Codex model catalog while honoring user overrides.",
          ),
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
        "Wait for the latest subagent task and return its final report when available. Use timeout_seconds=0 to read the in-memory status immediately.",
      inputSchema: {
        subagent_id: id,
        timeout_seconds: timeout.default(Math.min(30, config.waitMaxSeconds)),
      },
      outputSchema: waitShape,
      annotations: readonly,
    },
    (args, extra) =>
      respond(
        () =>
          manager.wait(args.subagent_id, {
            timeout: args.timeout_seconds,
            signal: extra.signal,
          }),
        renderReport,
      ),
  );

  server.registerTool(
    "wait_subagents",
    {
      description:
        "Read status and available final reports for up to 20 subagents in input order. A positive timeout waits until any task finishes or the shared deadline expires.",
      inputSchema: {
        subagent_ids: z.array(id).min(1).max(MAX_BATCH),
        timeout_seconds: timeout.default(0),
      },
      outputSchema: { results: z.array(z.object(waitShape)) },
      annotations: readonly,
    },
    (args, extra) =>
      respond(
        () =>
          manager.waitMany(args.subagent_ids, {
            timeout: args.timeout_seconds,
            signal: extra.signal,
          }),
        ({ results }) => results.map(renderReport).join("\n\n"),
      ),
  );

  server.registerTool(
    "get_subagent_history",
    {
      description:
        "Read a brief activity summary of a subagent's recent messages, commands, file changes, and tool calls, newest first. Pass next_cursor as cursor to read older activity.",
      inputSchema: {
        subagent_id: id,
        limit: z.number().int().min(1).max(HISTORY_MAX).default(HISTORY_DEFAULT),
        cursor: z.string().uuid().optional(),
      },
      outputSchema: {
        items: z.array(historyItem),
        next_cursor: z.string().nullable(),
      },
      annotations: readonly,
    },
    (args) =>
      respond(() => manager.history(args.subagent_id, args.limit, args.cursor), renderHistory),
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
    "delete_subagent",
    {
      description:
        "Permanently delete a subagent's Codex conversation and local registration once it is no longer needed. Requires confirm=true.",
      inputSchema: {
        subagent_id: id,
        confirm: z
          .boolean()
          .describe("Set to true to permanently delete the Codex conversation and local record."),
      },
      outputSchema: {
        subagent_id: id,
        deleted: z.boolean(),
      },
      annotations: writes,
    },
    (args) =>
      respond(
        () => manager.delete(args.subagent_id, args.confirm),
        (data) => `${data.subagent_id} deleted`,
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

  server.registerTool(
    "list_models",
    {
      description:
        "List accessible Codex models with their analyzed capability profiles, active tier mapping, routing mode, and persistent config path. Set refresh=true to re-read from Codex and re-analyze.",
      inputSchema: {
        refresh: z
          .boolean()
          .default(false)
          .describe("Force re-fetching the Codex model catalog and re-analyzing capabilities."),
      },
      outputSchema: {
        config_path: z.string(),
        mode: z.enum(["auto", "fixed"]),
        default_model: z.string().nullable(),
        tier_mapping: z.object({
          hard: z.string().nullable(),
          general: z.string().nullable(),
          cheap: z.string().nullable(),
        }),
        fetched_at: z.string().nullable(),
        refreshed: z.boolean(),
        warning: z.string().optional(),
        models: z.array(
          z.object({
            id: z.string(),
            display_name: z.string(),
            description: z.string(),
            is_default: z.boolean(),
            disabled: z.boolean(),
            tier: z.enum(["hard", "general", "cheap"]),
            cost: z.enum(["highest", "economical", "cheapest"]),
            capabilities: z.array(z.string()),
            best_for: z.array(z.string()),
            avoid_for: z.array(z.string()),
            reasoning_efforts: z.array(z.string()),
            input_modalities: z.array(z.string()),
            confidence: z.enum(["high", "medium", "low"]),
            source: z.enum(["curated", "heuristic", "llm"]),
          }),
        ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    (args) =>
      respond(
        async () =>
          (await manager.listModels({ refresh: args.refresh })) as unknown as Record<
            string,
            unknown
          >,
        (data) => renderModelCatalog(data as unknown as PublicModelCatalog),
      ),
  );
}
