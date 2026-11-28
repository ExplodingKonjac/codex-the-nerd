import {
  asNerdError,
  type Logger,
  modelRoutingFieldDescription,
  modelRoutingTable,
  type NerdConfig,
  NerdError,
  PRESETS,
  type SessionManager,
} from "@codex-the-nerd/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  renderChanges,
  renderError,
  renderModels,
  renderSession,
  renderSessionList,
  renderTranscript,
  renderWait,
} from "./render";

const MODEL_ROUTING_BLOCK = modelRoutingTable();

const PRESET_ENUM = z.enum(["implement", "review", "debug", "test", "verify", "algorithm"]);

const MODEL_FIELD = z
  .string()
  .optional()
  .describe(`Model id or alias (astra | sol | terra). ${modelRoutingFieldDescription()}`);

const EFFORT_FIELD = z
  .enum(["low", "medium", "high", "xhigh", "max", "ultra"])
  .optional()
  .describe("Default reasoning effort for this session's turns. Per-task overrides are allowed.");

const SANDBOX_FIELD = z
  .enum(["read-only", "workspace-write", "danger-full-access"])
  .default("workspace-write")
  .describe(
    "Codex sandbox. workspace-write is the default; read-only forbids edits; danger-full-access requires CODEX_NERD_ALLOW_DANGER=1.",
  );

const APPROVALS_FIELD = z
  .enum(["auto_review", "never"])
  .default("auto_review")
  .describe(
    "auto_review routes sandbox/network escalation requests through Codex auto-review. never forbids approvals entirely.",
  );

const WORKSPACE_FIELD = z
  .string()
  .optional()
  .describe(
    "Project directory (absolute, or relative to the MCP root). Defaults to the MCP client's workspace root.",
  );

interface ToolContext {
  server: McpServer;
  manager: SessionManager;
  config: NerdConfig;
  logger: Logger;
}

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

function ok(text: string, data: unknown): ToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: data as Record<string, unknown>,
  };
}

function fail(error: unknown): ToolResult {
  const nerdError = asNerdError(error);
  return {
    content: [{ type: "text", text: renderError(nerdError.toPayload()) }],
    structuredContent: { error: nerdError.toPayload() },
    isError: true,
  };
}

type Extra = {
  signal?: AbortSignal;
  _meta?: { progressToken?: string | number };
  sendNotification?: (notification: unknown) => Promise<void>;
};

function makeProgress(extra: Extra): (message: string) => void {
  const token = extra._meta?.progressToken;
  let count = 0;
  return (message: string) => {
    if (token === undefined || !extra.sendNotification) return;
    count += 1;
    void extra
      .sendNotification({
        method: "notifications/progress",
        params: { progressToken: token, progress: count, message },
      })
      .catch(() => undefined);
  };
}

export function registerTools(context: ToolContext): void {
  const { server, manager, config, logger } = context;

  server.registerTool(
    "start_session",
    {
      title: "Start a Codex nerd session",
      description: `Create a Codex "nerd" session in an existing workspace. The session is bound to a model and sandbox, and receives the strict nerd contract (acceptance criteria, smallest change, evidence required, structured report). Returns a session_id used by all other tools.

Pick the model deliberately:
${MODEL_ROUTING_BLOCK}

Use Sol for general implementation/review/debugging, Terra for mechanical work, and Astra only when the task is genuinely hard or Sol has failed. Pass model as an exact id or alias astra/sol/terra.`,
      inputSchema: {
        workspace: WORKSPACE_FIELD,
        title: z.string().max(120).optional().describe("Human-readable session title."),
        model: MODEL_FIELD,
        reasoning_effort: EFFORT_FIELD,
        sandbox: SANDBOX_FIELD,
        approvals: APPROVALS_FIELD,
        preset: PRESET_ENUM.optional().describe(
          `Nerd preset. One of: ${PRESETS.map((preset) => preset.name).join(", ")}.`,
        ),
        instructions: z
          .string()
          .max(20_000)
          .optional()
          .describe("Extra session-level instructions applied within the nerd contract."),
        ephemeral: z.boolean().default(false).describe("Do not persist the Codex thread to disk."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const session = await manager.startSession({
          ...(args.workspace ? { workspace: args.workspace } : {}),
          ...(args.title ? { title: args.title } : {}),
          ...(args.model ? { model: args.model } : {}),
          ...(args.reasoning_effort ? { reasoningEffort: args.reasoning_effort } : {}),
          sandbox: args.sandbox,
          approvals: args.approvals,
          ...(args.preset ? { preset: args.preset } : {}),
          ...(args.instructions ? { instructions: args.instructions } : {}),
          ephemeral: args.ephemeral,
        });
        return ok(renderSession(session), session);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "send_task",
    {
      title: "Send a task to the nerd",
      description: `Give the nerd a self-contained assignment. Returns a turn_id immediately; it never waits for completion. The nerd keeps the session's prior context, so do not repeat the whole brief.

Always provide acceptance criteria: checkable statements that define done. The nerd will restate them and stop if the goal is not checkable. Evidence required is built into the contract (commands, exit codes, tests, paths).

Model routing (per-turn override):
${MODEL_ROUTING_BLOCK}`,
      inputSchema: {
        session_id: z.string().min(1).describe("Session id returned by start_session."),
        task: z.string().min(1).max(50_000).describe("The goal, stated precisely."),
        acceptance_criteria: z
          .array(z.string().min(1).max(2_000))
          .max(30)
          .optional()
          .describe("Checkable criteria that define done."),
        constraints: z
          .array(z.string().min(1).max(2_000))
          .max(30)
          .optional()
          .describe(
            "Hard constraints: files to avoid, APIs, performance, style, do-not-touch rules.",
          ),
        preset: PRESET_ENUM.optional().describe("Emphasis preset for this assignment."),
        output_schema: z
          .record(z.unknown())
          .optional()
          .describe("Optional JSON Schema object for the final assistant message."),
        model: MODEL_FIELD,
        reasoning_effort: EFFORT_FIELD,
        mode: z
          .enum(["auto", "steer"])
          .default("auto")
          .describe(
            "auto steers if a turn is active, otherwise starts a turn. steer requires an active turn and fails fast otherwise.",
          ),
        images: z
          .array(z.string().min(1))
          .max(8)
          .optional()
          .describe("Image paths inside the workspace to attach."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await manager.sendTask(args.session_id, {
          task: args.task,
          ...(args.acceptance_criteria ? { acceptanceCriteria: args.acceptance_criteria } : {}),
          ...(args.constraints ? { constraints: args.constraints } : {}),
          ...(args.preset ? { preset: args.preset } : {}),
          ...(args.output_schema !== undefined ? { outputSchema: args.output_schema } : {}),
          ...(args.model ? { model: args.model } : {}),
          ...(args.reasoning_effort ? { reasoningEffort: args.reasoning_effort } : {}),
          mode: args.mode,
          ...(args.images ? { images: args.images } : {}),
        });
        return ok(
          `Turn ${result.turn_id} ${result.state} in session ${result.session_id}.\nCall wait_for_turn to get the report and evidence.`,
          result,
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "wait_for_turn",
    {
      title: "Wait for a nerd turn",
      description: `Wait until the latest (or specified) turn completes, fails, or is interrupted. Returns the final RESULT/CHANGES/EVIDENCE/RISKS report, observed commands with exit codes, changed files, and usage. On timeout it returns state="running" with the latest step — that is not an error; call it again. Progress notifications keep host idle timeouts alive.

The wait is capped at ${config.waitMaxSeconds}s (default ${config.waitDefaultSeconds}s).`,
      inputSchema: {
        session_id: z.string().min(1),
        turn_id: z
          .string()
          .optional()
          .describe("Turn to wait for; defaults to the latest/active turn."),
        timeout_seconds: z
          .number()
          .int()
          .min(0)
          .max(config.waitMaxSeconds)
          .optional()
          .describe(
            `Seconds to block. Default ${config.waitDefaultSeconds}; max ${config.waitMaxSeconds}.`,
          ),
        detail: z
          .enum(["report", "summary", "full"])
          .default("report")
          .describe(
            "report returns the final message + evidence; summary trims evidence; full keeps everything available.",
          ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      try {
        const result = await manager.waitForTurn(args.session_id, {
          ...(args.turn_id ? { turnId: args.turn_id } : {}),
          ...(args.timeout_seconds !== undefined ? { timeoutSeconds: args.timeout_seconds } : {}),
          ...(extra?.signal ? { signal: extra.signal } : {}),
          onProgress: makeProgress(extra as Extra),
        });
        const text =
          args.detail === "summary"
            ? renderWait({ ...result, evidence: result.evidence.slice(0, 5) })
            : renderWait(result);
        return ok(text, result);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_session",
    {
      title: "Inspect a nerd session",
      description:
        "Return the session's workspace, resolved model, sandbox/approval policy, status, active turn, token usage, pending approval (if any), warnings, and a summary of the last turn.",
      inputSchema: { session_id: z.string().min(1) },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const session = await manager.getSession(args.session_id);
        return ok(renderSession(session), session);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "list_sessions",
    {
      title: "List Codex sessions",
      description:
        "List Codex app-server sessions, newest first. Useful to find an existing session to resume. managed_only restricts the result to sessions created by codex-the-nerd.",
      inputSchema: {
        workspace: WORKSPACE_FIELD,
        managed_only: z.boolean().default(false),
        include_archived: z.boolean().default(false),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await manager.listSessions({
          ...(args.workspace ? { workspace: args.workspace } : {}),
          managedOnly: args.managed_only,
          includeArchived: args.include_archived,
          limit: args.limit,
        });
        return ok(renderSessionList(result.sessions, result.next_cursor), result);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "interrupt_turn",
    {
      title: "Interrupt a running nerd turn",
      description:
        "Stop the active Codex turn. Use this when the nerd is going in the wrong direction or the task changed. The session and its context remain; send a corrected task afterwards.",
      inputSchema: {
        session_id: z.string().min(1),
        reason: z.string().max(2_000).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await manager.interrupt(args.session_id, args.reason);
        return ok(`Interrupt requested for turn ${result.turn_id}.`, result);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "fork_session",
    {
      title: "Fork a nerd session",
      description:
        "Create a new session from an existing thread (optionally through a specific turn). Use it to try parallel alternatives without polluting the original conversation. The fork inherits workspace and settings.",
      inputSchema: {
        session_id: z.string().min(1),
        last_turn_id: z
          .string()
          .optional()
          .describe("Fork through this completed turn, inclusive."),
        model: MODEL_FIELD,
        instructions: z
          .string()
          .max(20_000)
          .optional()
          .describe("Extra developer instructions for the fork."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const session = await manager.forkSession(args.session_id, {
          ...(args.last_turn_id ? { lastTurnId: args.last_turn_id } : {}),
          ...(args.model ? { model: args.model } : {}),
          ...(args.instructions ? { instructions: args.instructions } : {}),
        });
        return ok(renderSession(session), session);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_transcript",
    {
      title: "Read a nerd transcript",
      description:
        "Paged transcript of a Codex thread (newest first): user messages, assistant reports, commands, file changes, MCP calls, plans, and optional reasoning. Tool output is truncated; use get_changes for diffs.",
      inputSchema: {
        session_id: z.string().min(1),
        turn_id: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(30),
        include_reasoning: z.boolean().default(false),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const page = await manager.transcript(args.session_id, {
          ...(args.turn_id ? { turnId: args.turn_id } : {}),
          ...(args.cursor ? { cursor: args.cursor } : {}),
          limit: args.limit,
          includeReasoning: args.include_reasoning,
        });
        return ok(renderTranscript(page), page);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_changes",
    {
      title: "Read nerd file changes",
      description:
        "Return changed files and unified diffs recorded by Codex, for one turn or the whole session. Optionally filter by path. Diffs are bounded; check the truncated flag.",
      inputSchema: {
        session_id: z.string().min(1),
        turn_id: z.string().optional(),
        scope: z.enum(["turn", "session"]).default("session"),
        path: z.string().optional().describe("Exact path or suffix filter."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const changes = await manager.changes(args.session_id, {
          ...(args.turn_id ? { turnId: args.turn_id } : {}),
          scope: args.scope,
          ...(args.path ? { path: args.path } : {}),
        });
        return ok(renderChanges(changes), changes);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "review_changes",
    {
      title: "Run Codex code review",
      description:
        "Run Codex's native review mode on uncommitted changes, a base branch, a commit, or custom instructions. It starts a turn; call wait_for_turn for findings. Review does not edit files.",
      inputSchema: {
        session_id: z.string().min(1),
        target: z.enum(["uncommittedChanges", "baseBranch", "commit", "custom"]),
        branch: z.string().optional().describe("Required when target=baseBranch."),
        sha: z.string().optional().describe("Required when target=commit."),
        instructions: z.string().max(10_000).optional().describe("Required when target=custom."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        let target:
          | { type: "uncommittedChanges" }
          | { type: "baseBranch"; branch: string }
          | { type: "commit"; sha: string; title: string | null }
          | { type: "custom"; instructions: string };
        switch (args.target) {
          case "baseBranch":
            if (!args.branch)
              throw new NerdError("invalid_input", "branch is required for target=baseBranch");
            target = { type: "baseBranch", branch: args.branch };
            break;
          case "commit":
            if (!args.sha)
              throw new NerdError("invalid_input", "sha is required for target=commit");
            target = { type: "commit", sha: args.sha, title: null };
            break;
          case "custom":
            if (!args.instructions)
              throw new NerdError("invalid_input", "instructions is required for target=custom");
            target = { type: "custom", instructions: args.instructions };
            break;
          default:
            target = { type: "uncommittedChanges" };
        }
        const result = await manager.review(args.session_id, { target });
        return ok(
          `Review turn ${result.turn_id} started in session ${result.session_id}. Call wait_for_turn for findings.`,
          result,
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "list_models",
    {
      title: "List Codex models",
      description: `List the live Codex model catalog with descriptions, reasoning efforts, and the curated Astra/Sol/Terra routing annotations.

${MODEL_ROUTING_BLOCK}`,
      inputSchema: {
        provider: z
          .string()
          .optional()
          .describe(
            "Optional Codex model provider id; lists that provider's catalog instead of the default.",
          ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await manager.listModels(args.provider);
        return ok(renderModels(result), result);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "close_session",
    {
      title: "Close a nerd session",
      description:
        "Close a session. detach unloads it (the Codex thread remains resumable), archive hides it from default lists, delete permanently removes it and requires confirm=true. Active turns are interrupted first.",
      inputSchema: {
        session_id: z.string().min(1),
        mode: z.enum(["detach", "archive", "delete"]).default("detach"),
        confirm: z.boolean().default(false),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await manager.closeSession(args.session_id, args.mode, args.confirm);
        return ok(`Session ${result.session_id} closed (${result.mode}).`, result);
      } catch (error) {
        logger.warn("close_session failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return fail(error);
      }
    },
  );
}
