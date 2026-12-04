import path from "node:path";
import type { ThreadItem, Turn, TurnStatus } from "../protocol";
import type {
  CommandEvidence,
  FileChangeEvidence,
  TranscriptEntry,
  TurnState,
  UsageSummary,
  WaitState,
} from "./types";

export const LIMITS = {
  report: 12_000,
  itemText: 2_000,
  itemOutput: 2_000,
  diff: 4_000,
  totalDiff: 60_000,
  transcriptItems: 30,
  transcriptMax: 100,
} as const;

export function shorten(text: string | null | undefined, max: number): string | undefined {
  if (!text) return undefined;
  if (text.length <= max) return text;
  const omitted = text.length - max;
  return `${text.slice(0, max)}\n… [truncated ${omitted} chars]`;
}

export function isoFromMs(value: number | null | undefined): string | null {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value).toISOString() : null;
}

export function isoFromSeconds(value: number | null | undefined): string | null {
  return typeof value === "number" && Number.isFinite(value)
    ? new Date(value * 1000).toISOString()
    : null;
}

export function mapTurnStatus(status: TurnStatus | "inProgress"): Exclude<WaitState, "cancelled"> {
  switch (status) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "interrupted":
      return "interrupted";
    default:
      return "running";
  }
}

export function patchKindLabel(kind: unknown): string {
  if (!kind || typeof kind !== "object") return "update";
  const type = (kind as { type?: unknown }).type;
  if (type === "add") return "add";
  if (type === "delete") return "delete";
  return "update";
}

export function usageSummaryFrom(
  usage: {
    total: {
      totalTokens: number;
      inputTokens: number;
      cachedInputTokens: number;
      cacheWriteInputTokens: number;
      outputTokens: number;
      reasoningOutputTokens: number;
    };
    last: {
      totalTokens: number;
      inputTokens: number;
      cachedInputTokens: number;
      cacheWriteInputTokens: number;
      outputTokens: number;
      reasoningOutputTokens: number;
    };
    modelContextWindow: number | null;
  } | null,
): UsageSummary | null {
  if (!usage) return null;
  const map = (entry: typeof usage.total) => ({
    total_tokens: entry.totalTokens,
    input_tokens: entry.inputTokens,
    cached_input_tokens: entry.cachedInputTokens,
    cache_write_input_tokens: entry.cacheWriteInputTokens,
    output_tokens: entry.outputTokens,
    reasoning_output_tokens: entry.reasoningOutputTokens,
  });
  return {
    last: map(usage.last),
    total: map(usage.total),
    model_context_window: usage.modelContextWindow,
  };
}

export function itemTimestamp(
  item: ThreadItem,
  key: "startedAtMs" | "completedAtMs",
): number | null {
  const value = (item as Record<string, unknown>)[key];
  return typeof value === "number" ? value : null;
}

export function agentMessageText(item: ThreadItem): string | null {
  return item.type === "agentMessage" ? item.text : null;
}

export function extractReport(turn: Turn | null, fallbackItems?: ThreadItem[]): string | null {
  const items = turn?.items?.length ? turn.items : (fallbackItems ?? []);
  let fallback: string | null = null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.type === "exitedReviewMode" && item.review.trim()) return item.review;
    if (item?.type === "agentMessage" && item.text.trim()) {
      if (item.phase === "final_answer") return item.text;
      fallback ??= item.text;
    }
  }
  return fallback;
}

export function recordFinalAnswer(turn: TurnState, item: ThreadItem): boolean {
  const explicit =
    item.type === "exitedReviewMode" ||
    (item.type === "agentMessage" && item.phase === "final_answer");
  const text =
    item.type === "exitedReviewMode"
      ? item.review
      : item.type === "agentMessage" && (explicit || item.phase == null)
        ? item.text
        : null;
  if (!text?.trim() || (!explicit && turn.finalAnswer?.explicit)) return false;
  if (turn.finalAnswer?.text === text && turn.finalAnswer.explicit === explicit) return false;
  turn.finalAnswer = { text, explicit };
  return true;
}

export function publicHistoryItem(item: ThreadItem, workspace: string) {
  const times = {
    started_at: isoFromMs(item.startedAtMs),
    completed_at: isoFromMs(item.completedAtMs),
  };
  switch (item.type) {
    case "userMessage": {
      const text = item.content
        .map((input) => (input.type === "text" ? input.text : `[${input.type}]`))
        .join("\n");
      return { type: "user_message" as const, ...times, text };
    }
    case "agentMessage":
      return {
        type: "agent_message" as const,
        ...times,
        text: item.text,
        phase: item.phase ?? null,
      };
    case "exitedReviewMode":
      return { type: "review_result" as const, ...times, text: item.review };
    case "commandExecution":
      return {
        type: "command" as const,
        ...times,
        command: item.command,
        status: item.status,
        exit_code: item.exitCode,
        output: item.aggregatedOutput ?? null,
      };
    case "fileChange":
      return {
        type: "file_change" as const,
        ...times,
        status: item.status,
        changes: item.changes.map((change) => ({
          path: workspaceRelativePath(change.path, workspace),
          kind: patchKindLabel(change.kind),
          diff: change.diff,
        })),
      };
    default:
      return null;
  }
}

export function extractEvidence(
  turn: Turn | null,
  fallbackItems?: ThreadItem[],
): CommandEvidence[] {
  const items = turn?.items?.length ? turn.items : (fallbackItems ?? []);
  const evidence: CommandEvidence[] = [];
  for (const item of items) {
    if (item.type !== "commandExecution") continue;
    evidence.push({
      command: item.command,
      cwd: item.cwd,
      status: item.status,
      exit_code: item.exitCode,
      duration_ms: item.durationMs,
      ...(item.aggregatedOutput
        ? { output_preview: shorten(item.aggregatedOutput, LIMITS.itemOutput) }
        : {}),
    });
  }
  return evidence;
}

export function workspaceRelativePath(candidate: string, workspace?: string | null): string {
  if (!workspace || !path.isAbsolute(candidate)) return candidate;
  const root = path.resolve(workspace);
  const absolute = path.resolve(candidate);
  if (absolute === root) return ".";
  if (absolute.startsWith(`${root}${path.sep}`)) return path.relative(root, absolute);
  return candidate;
}

export function extractFileChanges(
  turn: Turn | null,
  fallbackItems?: ThreadItem[],
  workspace?: string | null,
): FileChangeEvidence[] {
  const items = turn?.items?.length ? turn.items : (fallbackItems ?? []);
  const changes: FileChangeEvidence[] = [];
  for (const item of items) {
    if (item.type !== "fileChange") continue;
    for (const change of item.changes) {
      changes.push({
        path: workspaceRelativePath(change.path, workspace),
        kind: patchKindLabel(change.kind),
        ...(change.diff ? { diff_preview: shorten(change.diff, LIMITS.diff) } : {}),
      });
    }
  }
  return changes;
}

export function dedupePaths(changes: FileChangeEvidence[]): string[] {
  return [...new Set(changes.map((change) => change.path))];
}

export function turnStateFromTurn(turn: Turn, existing?: TurnState): TurnState {
  const startedAt = turn.startedAt != null ? turn.startedAt * 1000 : (existing?.startedAt ?? null);
  const completedAt = turn.completedAt != null ? turn.completedAt * 1000 : null;
  const state: TurnState = {
    id: turn.id,
    status: turn.status === "inProgress" ? "inProgress" : turn.status,
    startedAt,
    completedAt,
    durationMs: turn.durationMs,
    report: extractReport(turn) ?? existing?.report ?? null,
    ...(existing?.finalAnswer ? { finalAnswer: existing.finalAnswer } : {}),
    error: turn.error?.message ?? existing?.error ?? null,
    items: turn.items.length ? turn.items : (existing?.items ?? []),
    itemsView: turn.itemsView,
    diff: existing?.diff ?? null,
    hydrated: turn.itemsView === "full",
    ...(existing?.outputSchema !== undefined ? { outputSchema: existing.outputSchema } : {}),
    lastStep: existing?.lastStep ?? null,
    warnings: existing?.warnings ?? [],
  };
  const previousItems = existing?.items;
  const seen = previousItems?.length ? new Set(previousItems.map((item) => item.id)) : undefined;
  for (const item of turn.items) {
    if (!seen?.has(item.id)) recordFinalAnswer(state, item);
  }
  return state;
}

export function createTurnState(id: string, outputSchema?: unknown): TurnState {
  return {
    id,
    status: "inProgress",
    startedAt: Date.now(),
    completedAt: null,
    durationMs: null,
    report: null,
    error: null,
    items: [],
    itemsView: "notLoaded",
    diff: null,
    hydrated: false,
    ...(outputSchema !== undefined ? { outputSchema } : {}),
    lastStep: null,
    warnings: [],
  };
}

export function normalizeItem(
  item: ThreadItem,
  options: { includeReasoning: boolean },
): TranscriptEntry | null {
  const base = {
    item_id: item.id,
    turn_id: "",
    started_at: isoFromMs(itemTimestamp(item, "startedAtMs")),
    completed_at: isoFromMs(itemTimestamp(item, "completedAtMs")),
  };

  switch (item.type) {
    case "userMessage": {
      const text = item.content
        .map((entry) => {
          if (entry.type === "text") return entry.text;
          if (entry.type === "image" || entry.type === "localImage") return "[image]";
          if (entry.type === "localAudio" || entry.type === "audio") return "[audio]";
          return `[${entry.type}]`;
        })
        .join("\n");
      return { ...base, type: "user_message", role: "user", text: shorten(text, LIMITS.itemText) };
    }
    case "agentMessage":
      return {
        ...base,
        type: "agent_message",
        role: "assistant",
        text: shorten(item.text, LIMITS.itemText),
      };
    case "exitedReviewMode":
      return { ...base, type: "review_result", text: shorten(item.review, LIMITS.itemText) };
    case "commandExecution":
      return {
        ...base,
        type: "command",
        command: item.command,
        cwd: item.cwd,
        status: item.status,
        exit_code: item.exitCode,
        ...(item.aggregatedOutput
          ? { text: shorten(item.aggregatedOutput, LIMITS.itemOutput) }
          : {}),
      };
    case "fileChange": {
      const first = item.changes[0];
      return {
        ...base,
        type: "file_change",
        status: item.status,
        ...(first ? { path: first.path, diff: shorten(first.diff, LIMITS.diff) } : {}),
        summary: item.changes
          .map((change) => `${patchKindLabel(change.kind)}:${change.path}`)
          .join(", "),
      };
    }
    case "mcpToolCall":
      return {
        ...base,
        type: "mcp_tool_call",
        server: item.server,
        tool: item.tool,
        status: item.status,
        summary: item.error?.message ?? undefined,
      };
    case "plan":
      return { ...base, type: "plan", text: shorten(item.text, LIMITS.itemText) };
    case "reasoning":
      if (!options.includeReasoning) return null;
      return {
        ...base,
        type: "reasoning",
        text: shorten([...item.summary, ...item.content].join("\n"), LIMITS.itemText),
      };
    case "functionCallOutput":
      return {
        ...base,
        type: "tool_output",
        tool: item.name,
        text: shorten(
          typeof item.output === "string" ? item.output : JSON.stringify(item.output),
          LIMITS.itemOutput,
        ),
      };
    case "webSearch":
      return { ...base, type: "web_search", summary: item.query };
    case "imageView":
      return { ...base, type: "image_view", path: item.path };
    default:
      return { ...base, type: item.type };
  }
}

export function parseStructured(text: string | null): { value?: unknown; error?: string } {
  if (!text) return {};
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  const jsonText = start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;
  try {
    return { value: JSON.parse(jsonText) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
