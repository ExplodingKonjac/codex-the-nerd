import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { NerdConfig } from "../config";
import { asNerdError, NerdError } from "../errors";
import { type Logger, silentLogger } from "../logger";
import { ModelCatalogManager, type PublicModelCatalog } from "../model-catalog";
import { type SessionManager, THREAD_SOURCE } from "../session/manager";
import {
  registryBusy,
  registryError,
  type SubagentRecord,
  SubagentRegistry,
  type TaskSnapshot,
} from "./registry";

export const MAX_BATCH = 20;
export const HISTORY_DEFAULT = 10;
export const HISTORY_MAX = 100;
const POLL_MS = 500;
const LOCK_RETRY_MS = 25;
const STORE_TIMEOUT_MS = 2_000;
const HISTORY_CURSORS_MAX = 1024;
const UNCERTAIN_CODES = new Set(["timeout", "codex_crashed", "cancelled", "internal"]);

type State =
  | "idle"
  | "running"
  | "completed"
  | "failed"
  | "interrupted"
  | "unavailable"
  | "cancelled";
type Task = NonNullable<Awaited<ReturnType<SessionManager["latestTask"]>>>;
type PublicError = { code: string; message: string };
export type SubagentStatus = {
  subagent_id: string;
  state: State;
  error?: PublicError;
};
type SubagentReport = SubagentStatus & { report?: string };
type WaitOptions = { timeout: number; signal?: AbortSignal };

export class SubagentManager {
  private readonly registry: SubagentRegistry;
  private readonly modelCatalog: ModelCatalogManager;
  private readonly submissions = new Set<string>();
  private readonly owned = new Map<string, SubagentRecord>();
  private readonly snapshots = new Map<string, SubagentReport>();
  private readonly live = new Map<string, { dispatch: string | null; task: TaskSnapshot }>();
  private readonly pendingWrites = new Set<Promise<void>>();
  private readonly cursors = new Map<string, { id: string; cursor: string }>();
  private readonly unsubscribe: () => void;
  private readonly home: string;
  private closed = false;

  constructor(
    config: NerdConfig,
    private readonly sessions: SessionManager,
    private readonly logger: Logger = silentLogger,
  ) {
    this.registry = new SubagentRegistry(config.stateDir);
    this.modelCatalog = new ModelCatalogManager({
      config,
      logger,
      fetchModels: () => this.sessions.fetchAllModels(),
      analyzeModels: (unknowns, analyzerModelId) =>
        this.sessions.analyzeModelsWithCodex(unknowns, analyzerModelId),
      getCodexHome: () => this.codexHome(),
      isClosed: () => this.closed,
    });
    this.home = path.resolve(
      config.codexHome ?? process.env.CODEX_HOME?.trim() ?? path.join(os.homedir(), ".codex"),
    );
    this.unsubscribe = this.sessions.onTaskActivity((thread) => {
      if (thread) {
        const record = this.owned.get(thread);
        if (record) this.capture(record);
      } else {
        for (const record of this.owned.values()) {
          if (this.snapshots.get(record.id)?.state === "running")
            this.snapshots.set(record.id, lostTask(record.id));
        }
      }
    });
  }

  async checkState(): Promise<void> {
    await this.withRegistry(() => this.registry.open());
  }

  async shutdown(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.sessions.shutdown();
    } finally {
      this.unsubscribe();
      try {
        await Promise.allSettled(this.pendingWrites);
        await this.withRegistry(() => {
          for (const record of this.owned.values()) this.registry.release(record);
        });
      } finally {
        this.registry.close();
      }
    }
  }

  async spawn(options: {
    task: string;
    workspace?: string;
    title?: string;
    model?: string;
    access?: "read-only" | "workspace-write";
  }) {
    const access = options.access ?? "workspace-write";
    const workspace = await this.sessions.taskWorkspace(options.workspace);
    await this.checkState();
    const home = await this.codexHome();
    const selection = await this.modelCatalog.selectModel({
      requestedModel: options.model,
      task: options.task,
      access,
    });
    this.logger.info("Selected model for subagent", {
      model: selection.id,
      tier: selection.tier,
      source: selection.source,
      reason: selection.reason,
    });
    if (this.closed) {
      throw new NerdError("cancelled", "Subagent manager is shutting down.");
    }
    const session = await this.sessions.startSession({
      workspace,
      ...(options.title ? { title: options.title } : {}),
      model: selection.id,
      exactModel: true,
      sandbox: access,
    });
    const { record } = await this.withRegistry(() =>
      this.registry.register({
        home,
        thread: session.session_id,
        workspace,
        title: options.title ?? null,
        access,
        created: Date.now(),
      }),
    );
    const warnings = [
      ...(selection.warning ? [selection.warning] : []),
      ...safeWarnings(session.warnings),
    ];
    this.snapshots.set(record.id, { subagent_id: record.id, state: "idle" });
    try {
      const result = await this.submit(record, options.task, true);
      return {
        subagent_id: record.id,
        state: result.state,
        warnings,
      };
    } catch (error) {
      return {
        subagent_id: record.id,
        state: "submission_failed" as const,
        error: publicError(error),
        warnings,
      };
    }
  }

  async warmModelCatalog(): Promise<boolean> {
    return this.modelCatalog.warmCatalog();
  }

  async listModels(options: { refresh?: boolean } = {}): Promise<PublicModelCatalog> {
    return this.modelCatalog.getPublicCatalog(options);
  }

  async send(id: string, message: string, steer: boolean): Promise<SubagentStatus> {
    const record = await this.requireRecord(id);
    if (!steer) return this.submit(record, message);
    const task = await this.task(record);
    if (task?.state !== "running")
      throw new NerdError("turn_conflict", "There is no running task to steer.");
    this.checkOwner(record);
    await this.sessions.sendTask(record.thread, {
      task: message,
      mode: "steer",
      ...(record.access ? { access: record.access } : {}),
    });
    return { subagent_id: id, state: "running" };
  }

  async interrupt(id: string): Promise<SubagentStatus & { interrupt_requested: boolean }> {
    const record = await this.requireRecord(id);
    const task = await this.task(record);
    if (task?.state !== "running") return { ...status(id, task), interrupt_requested: false };
    this.checkOwner(record);
    try {
      await this.sessions.interrupt(record.thread);
      return { ...status(id, task), interrupt_requested: true };
    } catch (error) {
      const refreshed = await this.task(record, true);
      if (refreshed?.state === "running") throw error;
      return { ...status(id, refreshed), interrupt_requested: false };
    }
  }

  async wait(id: string, options: WaitOptions): Promise<SubagentReport> {
    const [entry] = await this.observe([id], options);
    return entry ?? timedOut(id);
  }

  async waitMany(ids: string[], options: WaitOptions) {
    if (ids.length < 1 || ids.length > MAX_BATCH || new Set(ids).size !== ids.length) {
      throw new NerdError("invalid_input", `Provide 1–${MAX_BATCH} distinct subagent IDs.`);
    }
    return { results: await this.observe(ids, options) };
  }

  async history(id: string, limit = HISTORY_DEFAULT, cursor?: string) {
    if (!Number.isInteger(limit) || limit < 1 || limit > HISTORY_MAX) {
      throw new NerdError("invalid_input", `Provide a history limit from 1 to ${HISTORY_MAX}.`);
    }
    const anchor = cursor ? this.cursors.get(cursor) : undefined;
    if (cursor !== undefined && anchor?.id !== id) {
      throw new NerdError("invalid_input", "Invalid history cursor. Start a new history query.");
    }
    const record = await this.requireRecord(id);
    const page = await this.sessions.historyPage(
      record.thread,
      record.workspace,
      limit,
      anchor?.cursor,
    );
    let nextCursor: string | null = null;
    if (page.nextCursor) {
      nextCursor = randomUUID();
      this.cursors.set(nextCursor, { id, cursor: page.nextCursor });
      if (this.cursors.size > HISTORY_CURSORS_MAX) {
        const oldest = this.cursors.keys().next();
        if (!oldest.done) this.cursors.delete(oldest.value);
      }
    }
    return { items: page.items, next_cursor: nextCursor };
  }

  async list(workspaceArg?: string, limit = 20, cursor?: string) {
    const workspace = await this.sessions.taskWorkspace(workspaceArg, false);
    const home = await this.codexHome();
    const page = await this.withRegistry(() => this.registry.list(home, workspace, limit, cursor));
    return {
      subagents: page.records.map((record) => ({
        subagent_id: record.id,
        title: record.title,
        workspace: record.workspace,
        created_at: new Date(record.created).toISOString(),
      })),
      next_cursor: page.nextCursor,
    };
  }

  async delete(id: string, confirm: boolean): Promise<{ subagent_id: string; deleted: boolean }> {
    if (!confirm) {
      throw new NerdError("invalid_input", "Deleting a subagent requires confirm=true.");
    }
    if (this.submissions.has(id)) {
      throw new NerdError(
        "turn_conflict",
        "A task submission is in progress. Wait before deleting this subagent.",
      );
    }
    const home = await this.codexHome();
    const record = await this.requireRecord(id);
    this.checkOwner(record);
    await this.sessions.deleteThread(record.thread);
    this.owned.delete(record.thread);
    this.live.delete(id);
    this.snapshots.delete(id);
    for (const [token, entry] of this.cursors) {
      if (entry.id === id) this.cursors.delete(token);
    }
    await this.withRegistry(() => this.registry.delete(home, id));
    return { subagent_id: id, deleted: true };
  }

  async migrate() {
    const home = await this.codexHome();
    await this.checkState();
    let imported = 0;
    let existing = 0;
    let cursor: string | undefined;
    const seen = new Set<string>();
    do {
      const page = await this.sessions.legacyThreads(cursor);
      for (const thread of page.data) {
        if (thread.threadSource !== THREAD_SOURCE || thread.ephemeral) continue;
        const workspace = await fs.realpath(thread.cwd).catch(() => path.resolve(thread.cwd));
        const saved = await this.withRegistry(() =>
          this.registry.register({
            home,
            thread: thread.id,
            workspace,
            title: thread.name ?? null,
            access: null,
            created: thread.createdAt * 1000,
          }),
        );
        if (saved.inserted) imported++;
        else existing++;
      }
      cursor = page.nextCursor ?? undefined;
      if (cursor && seen.has(cursor))
        throw new NerdError(
          "codex_rpc_error",
          "Codex repeated a migration page. Re-run migration to continue.",
        );
      if (cursor) seen.add(cursor);
    } while (cursor);
    return { imported, existing };
  }

  private async codexHome(): Promise<string> {
    return fs.realpath(this.home).catch(() => this.home);
  }

  private async requireRecord(id: string): Promise<SubagentRecord> {
    const home = await this.codexHome();
    const record = await this.withRegistry(() => this.registry.get(home, id));
    if (!record)
      throw new NerdError(
        "subagent_not_found",
        "Subagent not found. Use list_subagents to find its ID.",
      );
    return record;
  }

  private checkOwner(record: SubagentRecord): void {
    if (record.owner !== process.pid && ownerAlive(record.owner)) {
      throw new NerdError(
        "turn_conflict",
        "This task is running in another MCP process. Interrupt or steer it from the host that started it.",
      );
    }
  }

  private async task(record: SubagentRecord, fresh = false): Promise<Task | null> {
    const task = await this.sessions.latestTask(
      record.thread,
      fresh || record.uncertain === 1 || record.owner !== process.pid,
    );
    if (record.uncertain && task && task.id !== record.baseline)
      await this.withRegistry(() => this.registry.acknowledge(record));
    return task;
  }

  private async submit(
    record: SubagentRecord,
    message: string,
    newThread = false,
  ): Promise<SubagentStatus> {
    if (this.submissions.has(record.id))
      throw new NerdError("turn_conflict", "A task submission is already in progress.");
    this.submissions.add(record.id);
    try {
      const latest = newThread ? null : await this.task(record, Boolean(record.dispatch));
      if (
        record.dispatch &&
        (!latest || latest.id === record.baseline) &&
        ownerAlive(record.owner)
      ) {
        throw new NerdError(
          "submission_uncertain",
          "The previous submission is awaiting confirmation. Check its status before sending again. Restart the submitting host if it never appears.",
        );
      }
      if (latest?.state === "running")
        throw new NerdError(
          "turn_conflict",
          "A task is already running. Wait, steer, or interrupt it.",
        );
      const claim = await this.withRegistry(() => this.registry.claim(record, latest?.id ?? null));
      if (!claim)
        throw new NerdError(
          "turn_conflict",
          "A concurrent submission changed this subagent. Check its status and retry.",
        );
      const previous = this.snapshots.get(record.id);
      this.owned.set(record.thread, claim);
      this.live.delete(record.id);
      this.snapshots.set(record.id, { subagent_id: record.id, state: "running" });
      try {
        await this.sessions.sendTask(record.thread, {
          task: message,
          mode: "new",
          ...(record.access ? { access: record.access } : {}),
        });
      } catch (error) {
        if (UNCERTAIN_CODES.has(asNerdError(error).code)) {
          throw new NerdError(
            "submission_uncertain",
            "Codex did not confirm the task. Wait on this subagent before retrying.",
          );
        }
        await this.withRegistry(() => this.registry.release(claim));
        this.owned.delete(record.thread);
        this.live.delete(record.id);
        this.snapshots.set(record.id, previous ?? savedStatus(record));
        throw error;
      }
      return { subagent_id: record.id, state: "running" };
    } finally {
      this.submissions.delete(record.id);
    }
  }

  private capture(record: SubagentRecord): void {
    const task = this.sessions.liveTask(record.thread);
    if (!task || task.id === record.baseline) return;
    const previous = this.live.get(record.id);
    if (previous?.dispatch === record.dispatch) {
      if (previous.task.id !== task.id) return;
      if (previous.task.state === task.state && previous.task.report === task.report) return;
    }
    this.live.set(record.id, { dispatch: record.dispatch, task });
    this.snapshots.set(record.id, reportStatus(record.id, task.state, task.report));
    const writing = this.withRegistry(() => {
      if (this.live.get(record.id)?.task === task) this.registry.saveSnapshot(record, task);
    }).catch((error) => {
      this.logger.warn("Could not save latest subagent result", {
        id: record.id,
        error: String(error),
      });
    });
    this.pendingWrites.add(writing);
    void writing.then(() => this.pendingWrites.delete(writing));
  }

  private async withRegistry<T>(operation: () => T): Promise<T> {
    const deadline = performance.now() + STORE_TIMEOUT_MS;
    while (true) {
      try {
        return operation();
      } catch (error) {
        if (error instanceof NerdError) throw error;
        const remaining = deadline - performance.now();
        if (!registryBusy(error) || remaining <= 0) throw registryError(error);
        await delay(Math.min(LOCK_RETRY_MS, remaining));
      }
    }
  }

  private async observe(ids: string[], options: WaitOptions): Promise<SubagentReport[]> {
    const deadline = performance.now() + options.timeout * 1_000;
    const cancelled = (): SubagentReport[] =>
      ids.map((id) => ({ subagent_id: id, state: "cancelled" }));
    const cached = (id: string) => this.snapshots.get(id) ?? timedOut(id);
    if (options.signal?.aborted) return cancelled();
    if (options.timeout === 0) return ids.map(cached);

    const budget = new AbortController();
    const abort = () => budget.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, Math.max(0, deadline - performance.now()));
    const snapshots = ids.map(cached);
    const threads = new Set<string>();
    const watchedIds = new Set(ids);
    let wake: (() => void) | undefined;
    const cleanup = this.sessions.onTaskActivity((thread) => {
      const owned = thread ? this.owned.get(thread) : undefined;
      if (!thread || threads.has(thread) || (owned && watchedIds.has(owned.id))) wake?.();
    });
    try {
      const home = await interruptible(this.codexHome(), budget.signal);
      if (home === undefined) return options.signal?.aborted ? cancelled() : ids.map(cached);
      while (!budget.signal.aborted && !this.closed && performance.now() < deadline) {
        let locked = false;
        let finished = false;
        for (const [index, id] of ids.entries()) {
          if (budget.signal.aborted || performance.now() >= deadline) break;
          try {
            const record = this.registry.get(home, id);
            if (record) threads.add(record.thread);
            const owner = record ? this.owned.get(record.thread) : undefined;
            const local =
              owner && owner.dispatch === record?.dispatch ? this.snapshots.get(id) : undefined;
            const entry = local ?? (record ? savedStatus(record) : unknownSubagent(id));
            snapshots[index] = entry;
            if (record) this.snapshots.set(id, entry);
            if (terminal(entry)) finished = true;
          } catch (error) {
            if (registryBusy(error)) {
              locked = true;
              snapshots[index] = cached(id);
              if (terminal(snapshots[index])) finished = true;
            } else {
              snapshots[index] = unavailable(
                id,
                error instanceof NerdError ? error : registryError(error),
              );
            }
          }
        }
        if (finished || (!locked && !snapshots.some((entry) => entry.state === "running"))) break;
        const remaining = deadline - performance.now();
        if (remaining <= 0 || budget.signal.aborted) break;
        await new Promise<void>((resolve) => {
          const poll = setTimeout(
            () => wake?.(),
            Math.min(locked ? LOCK_RETRY_MS : POLL_MS, remaining),
          );
          wake = () => {
            clearTimeout(poll);
            wake = undefined;
            budget.signal.removeEventListener("abort", onStop);
            resolve();
          };
          const onStop = wake;
          budget.signal.addEventListener("abort", onStop, { once: true });
        });
      }
      return options.signal?.aborted ? cancelled() : snapshots;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      cleanup();
    }
  }
}

async function interruptible<T>(work: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const abort = () => resolve(undefined);
    signal.addEventListener("abort", abort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}

function ownerAlive(pid: number | null): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function terminal(entry: SubagentStatus): boolean {
  return entry.state === "completed" || entry.state === "failed" || entry.state === "interrupted";
}

function status(id: string, task: Task | null): SubagentStatus {
  return { subagent_id: id, state: task?.state ?? "idle" };
}

function reportStatus(
  id: string,
  state: TaskSnapshot["state"],
  report: string | null,
): SubagentReport {
  return { subagent_id: id, state, ...(report !== null && state !== "running" ? { report } : {}) };
}

function savedStatus(record: SubagentRecord): SubagentReport {
  if (record.dispatch && record.dispatch !== record.snapshot_dispatch) {
    return ownerAlive(record.owner)
      ? { subagent_id: record.id, state: "running" }
      : lostTask(record.id);
  }
  if (
    !record.snapshot_state ||
    (record.snapshot_state === "running" && !ownerAlive(record.owner))
  ) {
    return lostTask(record.id);
  }
  return reportStatus(record.id, record.snapshot_state, record.snapshot_report);
}

function lostTask(id: string): SubagentReport {
  return {
    subagent_id: id,
    state: "unavailable",
    error: {
      code: "unavailable",
      message: "No current result is available. Use get_subagent_history to inspect saved records.",
    },
  };
}

function timedOut(id: string): SubagentReport {
  return {
    subagent_id: id,
    state: "unavailable",
    error: { code: "timeout", message: "No status became available within the wait budget." },
  };
}

function unknownSubagent(id: string): SubagentReport {
  return unavailable(id, new NerdError("subagent_not_found", "Subagent not found."));
}

function unavailable(id: string, error: unknown): SubagentStatus {
  return { subagent_id: id, state: "unavailable", error: publicError(error) };
}

function safeWarnings(warnings: string[]): string[] {
  const visible: string[] = [];
  if (warnings.some((warning) => warning.includes("fell back to approvals=never"))) {
    visible.push("Auto-review is unavailable. Codex will run without interactive approvals.");
  }
  if (warnings.some((warning) => warning.includes("not a git repository"))) {
    visible.push("This workspace is outside a git repository.");
  }
  return visible;
}

export function publicError(error: unknown): PublicError {
  const { code, message, hint } = asNerdError(error);
  switch (code) {
    case "session_not_found":
      return { code: "unavailable", message: "The saved Codex conversation is unavailable." };
    case "codex_rpc_error":
      return { code, message: "Codex rejected the request. Check the input and the server logs." };
    case "internal":
      return { code, message: "The request could not be completed. Check the server logs." };
    case "timeout":
      return { code, message: "Codex did not respond before the deadline." };
    case "turn_not_found":
      return { code, message: "There is no running task." };
    case "codex_unsupported":
      return {
        code,
        message:
          "This Codex version does not support the request. Run doctor to check the installation.",
      };
    case "codex_not_authenticated":
      return { code, message: "Codex needs authentication. Run doctor to check the installation." };
    default:
      return { code, message: hint ? `${message} ${hint}` : message };
  }
}
