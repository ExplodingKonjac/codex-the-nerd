import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { NerdConfig } from "../config";
import { asNerdError, NerdError } from "../errors";
import { type SessionManager, THREAD_SOURCE } from "../session/manager";
import type { TurnSnapshot } from "../session/types";
import { type SubagentRecord, SubagentRegistry } from "./registry";

export const MAX_BATCH = 20;
const POLL_MS = 500;
const REPORT_LIMIT = 8000;
const PATH_LIMIT = 50;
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
  progress?: string;
  error?: PublicError;
};
type SubagentReport = SubagentStatus & Partial<ReturnType<typeof boundedOutput>>;
type WaitOptions = { timeout: number; signal?: AbortSignal };
type Observation = { status: SubagentStatus; record?: SubagentRecord; task?: Task | null };

export class SubagentManager {
  private readonly registry: SubagentRegistry;
  private readonly submissions = new Set<string>();
  private readonly owned = new Map<string, SubagentRecord>();
  private readonly home: string;

  constructor(
    config: NerdConfig,
    private readonly sessions: SessionManager,
  ) {
    this.registry = new SubagentRegistry(config.stateDir);
    this.home = path.resolve(
      config.codexHome ?? process.env.CODEX_HOME?.trim() ?? path.join(os.homedir(), ".codex"),
    );
  }

  checkState(): void {
    this.registry.open();
  }

  async shutdown(): Promise<void> {
    try {
      await this.sessions.shutdown();
    } finally {
      try {
        for (const record of this.owned.values()) this.registry.release(record);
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
    const workspace = await this.sessions.taskWorkspace(options.workspace);
    this.checkState();
    const home = await this.codexHome();
    const session = await this.sessions.startSession({
      workspace,
      ...(options.title ? { title: options.title } : {}),
      ...(options.model ? { model: options.model } : {}),
      sandbox: options.access ?? "workspace-write",
    });
    const { record } = this.registry.register({
      home,
      thread: session.session_id,
      workspace,
      title: options.title ?? null,
      access: options.access ?? "workspace-write",
      created: Date.now(),
    });
    try {
      const result = await this.submit(record, options.task, true);
      return {
        subagent_id: record.id,
        state: result.state,
        warnings: safeWarnings(session.warnings),
      };
    } catch (error) {
      return {
        subagent_id: record.id,
        state: "submission_failed" as const,
        error: publicError(error),
        warnings: safeWarnings(session.warnings),
      };
    }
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

  async wait(id: string, options: WaitOptions & { evidence: boolean }): Promise<SubagentReport> {
    const [entry] = await this.observe([id], options);
    if (!entry) throw new NerdError("internal", "Missing observation.");
    if (!entry.record || !entry.task || !terminal(entry.status) || options.signal?.aborted)
      return entry.status;
    const { record, task } = entry;
    try {
      const output = await this.sessions.taskReport(record.thread, task.id, record.workspace);
      return { ...entry.status, ...boundedOutput(output, options.evidence) };
    } catch {
      return { ...entry.status, truncated: ["history"] };
    }
  }

  async waitMany(ids: string[], options: WaitOptions) {
    if (ids.length < 1 || ids.length > MAX_BATCH || new Set(ids).size !== ids.length) {
      throw new NerdError("invalid_input", `Provide 1–${MAX_BATCH} distinct subagent IDs.`);
    }
    return { results: (await this.observe(ids, options)).map((entry) => entry.status) };
  }

  async list(workspaceArg?: string, limit = 20, cursor?: string) {
    const workspace = await this.sessions.taskWorkspace(workspaceArg, false);
    const page = this.registry.list(await this.codexHome(), workspace, limit, cursor);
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

  async migrate() {
    const home = await this.codexHome();
    this.checkState();
    let imported = 0;
    let existing = 0;
    let cursor: string | undefined;
    const seen = new Set<string>();
    do {
      const page = await this.sessions.legacyThreads(cursor);
      for (const thread of page.data) {
        if (thread.threadSource !== THREAD_SOURCE || thread.ephemeral) continue;
        const workspace = await fs.realpath(thread.cwd).catch(() => path.resolve(thread.cwd));
        const saved = this.registry.register({
          home,
          thread: thread.id,
          workspace,
          title: thread.name ?? null,
          access: null,
          created: thread.createdAt * 1000,
        });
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
    const record = this.registry.get(await this.codexHome(), id);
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
    if (record.uncertain && task && task.id !== record.baseline) this.registry.acknowledge(record);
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
      const claim = this.registry.claim(record, latest?.id ?? null);
      if (!claim)
        throw new NerdError(
          "turn_conflict",
          "A concurrent submission changed this subagent. Check its status and retry.",
        );
      this.owned.set(record.id, claim);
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
        this.registry.release(claim);
        this.owned.delete(record.id);
        throw error;
      }
      this.registry.acknowledge(claim);
      return { subagent_id: record.id, state: "running" };
    } finally {
      this.submissions.delete(record.id);
    }
  }

  private async observe(ids: string[], options: WaitOptions): Promise<Observation[]> {
    const deadline = Date.now() + options.timeout * 1000;
    const home = await this.codexHome();
    const records = ids.map((id) => this.registry.get(home, id));
    const threads = new Set(records.map((record) => record?.thread));
    let revision = 0;
    let wake: (() => void) | undefined;
    const cleanup = this.sessions.onTaskActivity((thread) => {
      if (!thread || threads.has(thread)) {
        revision++;
        wake?.();
      }
    });
    const aborted = () => wake?.();
    options.signal?.addEventListener("abort", aborted);
    const snapshots: Observation[] = ids.map((id, index) => ({
      status: records[index]
        ? unavailable(id, new NerdError("timeout", "Status did not arrive before the deadline."))
        : unavailable(id, new NerdError("subagent_not_found", "Subagent not found.")),
    }));
    const cancelled = () =>
      ids.map((id) => ({ status: { subagent_id: id, state: "cancelled" as const } }));
    try {
      while (true) {
        if (options.signal?.aborted) return cancelled();
        const observedRevision = revision;
        const lookup = mapLimited(ids, 4, async (id, index) => {
          if (options.signal?.aborted || (options.timeout > 0 && Date.now() >= deadline)) return;
          const record = records[index];
          if (!record) return;
          try {
            const current = this.registry.get(home, id) ?? record;
            const task = await this.task(current);
            const pending =
              current.dispatch &&
              (!task || task.id === current.baseline) &&
              ownerAlive(current.owner);
            snapshots[index] = {
              status: pending
                ? {
                    subagent_id: id,
                    state: "running",
                    progress: "Waiting for Codex to confirm task submission.",
                  }
                : status(id, task),
              record,
              task,
            };
          } catch (error) {
            snapshots[index] = { status: unavailable(id, error) };
          }
        });
        await until(lookup, options.timeout > 0 ? deadline : null, options.signal);
        if (options.signal?.aborted) return cancelled();
        if (
          snapshots.some((entry) => terminal(entry.status)) ||
          !snapshots.some((entry) => entry.status.state === "running") ||
          Date.now() >= deadline
        )
          return [...snapshots];
        if (revision !== observedRevision) continue;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(
            () => wake?.(),
            Math.min(POLL_MS, Math.max(0, deadline - Date.now())),
          );
          wake = () => {
            clearTimeout(timer);
            wake = undefined;
            resolve();
          };
          if (options.signal?.aborted || revision !== observedRevision) wake();
        });
      }
    } finally {
      options.signal?.removeEventListener("abort", aborted);
      cleanup();
    }
  }
}

async function until(work: Promise<unknown>, deadline: number | null, signal?: AbortSignal) {
  let timer: NodeJS.Timeout | undefined;
  let abort: (() => void) | undefined;
  try {
    await Promise.race([
      work,
      new Promise<void>((resolve) => {
        if (deadline !== null) timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
        abort = resolve;
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) resolve();
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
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
  return {
    subagent_id: id,
    state: task?.state ?? "idle",
    ...(task?.state === "running"
      ? { progress: task.progress?.slice(0, 300) ?? "Codex is working." }
      : {}),
  };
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

function boundedOutput(output: TurnSnapshot, detail: boolean) {
  const failed = output.evidence.filter(
    (entry) => entry.status === "failed" || (entry.exit_code !== null && entry.exit_code !== 0),
  );
  const failures = new Set(failed);
  const commands = detail
    ? [...failed, ...output.evidence.filter((entry) => !failures.has(entry))]
    : failed;
  const commandLimit = detail ? 20 : 5;
  const truncated: string[] = [];
  if (output.incomplete) truncated.push("history");
  if ((output.report?.length ?? 0) > REPORT_LIMIT) truncated.push("report");
  if (output.changed_files.length > PATH_LIMIT) truncated.push("changed_files");
  const selected = commands.slice(0, commandLimit);
  if (commands.length > commandLimit || selected.some((entry) => entry.command.length > 300))
    truncated.push("commands");
  return {
    ...(output.report ? { report: output.report.slice(0, REPORT_LIMIT) } : {}),
    changed_files: output.changed_files.slice(0, PATH_LIMIT),
    commands: selected.map((entry) => ({
      command: entry.command.slice(0, 300),
      exit_code: entry.exit_code,
      status: entry.status,
    })),
    ...(truncated.length ? { truncated } : {}),
  };
}

async function mapLimited<T>(
  values: T[],
  limit: number,
  read: (value: T, index: number) => Promise<void>,
): Promise<void> {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(values.length, limit) }, async () => {
      while (index < values.length) {
        const current = index++;
        await read(values[current] as T, current);
      }
    }),
  );
}
