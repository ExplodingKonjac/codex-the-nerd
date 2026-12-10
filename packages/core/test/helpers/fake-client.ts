import { NerdError } from "../../src/errors";
import type { CodexClient } from "../../src/session/manager";

export interface FakeModelOptions {
  id: string;
  displayName: string;
  description: string;
  isDefault?: boolean;
}

export class FakeCodexClient implements CodexClient {
  readonly calls: Array<{ method: string; params: unknown }> = [];
  readonly threads = new Map<string, any>();
  private readonly archivedThreads = new Set<string>();
  readonly turns = new Map<string, any[]>();
  readonly turnItems = new Map<string, any[]>();
  readonly approvals: any[] = [];
  private notificationHandler: ((notification: any) => void) | null = null;
  private requestHandler: ((request: any) => Promise<unknown>) | null = null;
  private exitHandler:
    | ((info: { code: number | null; signal: NodeJS.Signals | null }) => void)
    | null = null;
  private nextThread = 1;
  private nextTurn = 1;
  private readonly models: FakeModelOptions[];

  failAutoReview = false;
  failStartThread: Error | null = null;
  steerError: Error | null = null;

  constructor(options: { models?: FakeModelOptions[] } = {}) {
    this.models = options.models ?? [
      {
        id: "gpt-6.2-astra",
        displayName: "GPT-6.2-Astra",
        description: "Our most capable model for complex coding and professional work.",
      },
      {
        id: "gpt-6.2-sol",
        displayName: "GPT-6.2-Sol",
        description: "Fast, go-to model for coding and everyday work.",
        isDefault: true,
      },
      {
        id: "gpt-6.1-terra",
        displayName: "GPT-6.1 Terra",
        description: "Efficient model that excels at visual understanding and computer use.",
      },
    ];
  }

  async ensureStarted(): Promise<unknown> {
    return {};
  }

  async readAccount(): ReturnType<CodexClient["readAccount"]> {
    return { account: { type: "apiKey" }, userId: null, requiresOpenaiAuth: true };
  }

  onNotification(handler: (notification: any) => void): void {
    this.notificationHandler = handler;
  }

  onServerRequest(handler: (request: any) => Promise<unknown>): void {
    this.requestHandler = handler;
  }

  onExit(handler: (info: { code: number | null; signal: NodeJS.Signals | null }) => void): void {
    this.exitHandler = handler;
  }

  async startThread(params: any): Promise<any> {
    this.calls.push({ method: "thread/start", params });
    if (this.failStartThread) throw this.failStartThread;
    if (this.failAutoReview && params.approvalsReviewer === "auto_review") {
      throw new NerdError("codex_rpc_error", "approvalsReviewer auto_review is unsupported");
    }
    const now = Date.now();
    const id = `00000000-0000-7000-8000-${String(this.nextThread++).padStart(12, "0")}`;
    const thread = {
      id,
      sessionId: id,
      forkedFromId: null,
      parentThreadId: null,
      preview: "test session",
      ephemeral: params.ephemeral ?? false,
      section: null,
      sectionEnteredAt: null,
      projectId: null,
      historyMode: "paginated",
      modelProvider: "openai",
      model: params.model ?? "gpt-6.2-sol",
      reasoningEffort: null,
      createdAt: Math.floor(now / 1000),
      updatedAt: Math.floor(now / 1000),
      recencyAt: Math.floor(now / 1000),
      status: { type: "idle" },
      path: null,
      cwd: params.cwd,
      cliVersion: "0.172.0",
      originator: "test",
      source: "appServer",
      threadSource: params.threadSource ?? null,
      agentNickname: null,
      agentRole: null,
      gitInfo: null,
      name: null,
      turns: [],
    };
    this.threads.set(id, thread);
    this.turns.set(id, []);
    return {
      thread,
      model: thread.model,
      modelProvider: "openai",
      serviceTier: null,
      disabledPluginIds: [],
      cwd: params.cwd,
      instructionSources: [],
      approvalPolicy: params.approvalPolicy,
      approvalsReviewer: params.approvalsReviewer,
      sandbox: params.sandbox,
      reasoningEffort: null,
    };
  }

  async resumeThread(params: any): Promise<any> {
    this.calls.push({ method: "thread/resume", params });
    const thread = this.threads.get(params.threadId);
    if (!thread) throw new NerdError("codex_rpc_error", "thread not found");
    if (thread.ephemeral) {
      throw new NerdError("codex_rpc_error", `no rollout found for thread id ${thread.id}`);
    }
    return {
      thread,
      model: thread.model,
      modelProvider: "openai",
      serviceTier: null,
      disabledPluginIds: [],
      cwd: thread.cwd,
      instructionSources: [],
      approvalPolicy: "never",
      approvalsReviewer: "user",
      sandbox: "workspace-write",
      reasoningEffort: null,
    };
  }

  async forkThread(params: any): Promise<any> {
    this.calls.push({ method: "thread/fork", params });
    const source = this.threads.get(params.threadId);
    if (!source) throw new NerdError("codex_rpc_error", "thread not found");
    const forked = await this.startThread({
      ...params,
      cwd: source.cwd,
      model: params.model ?? source.model,
      threadSource: params.threadSource ?? "codex-the-nerd",
    });
    forked.thread.forkedFromId = source.id;
    return forked;
  }

  async archiveThread(params: any): Promise<void> {
    this.calls.push({ method: "thread/archive", params });
    const thread = this.threads.get(params.threadId);
    if (thread) {
      thread.status = { type: "notLoaded" };
      this.archivedThreads.add(params.threadId);
    }
  }

  async deleteThread(params: any): Promise<void> {
    this.calls.push({ method: "thread/delete", params });
    this.threads.delete(params.threadId);
    this.turns.delete(params.threadId);
  }

  async unsubscribeThread(params: any): Promise<void> {
    this.calls.push({ method: "thread/unsubscribe", params });
  }

  async setThreadName(params: any): Promise<void> {
    this.calls.push({ method: "thread/name/set", params });
    const thread = this.threads.get(params.threadId);
    if (thread?.ephemeral) {
      throw new NerdError(
        "codex_rpc_error",
        `ephemeral thread does not support metadata updates: ${thread.id}`,
      );
    }
    if (thread) thread.name = params.name;
  }

  async listThreads(
    params: Parameters<CodexClient["listThreads"]>[0],
  ): ReturnType<CodexClient["listThreads"]> {
    this.calls.push({ method: "thread/list", params });
    const cwd = typeof params.cwd === "string" ? [params.cwd] : params.cwd;
    const providers = params.modelProviders ?? ["openai"];
    const offset = Number(params.cursor ?? 0);
    const threads = [...this.threads.values()]
      .filter((thread) => {
        const selectedSource = params.sourceKinds?.length
          ? params.sourceKinds.includes(thread.source)
          : ["cli", "vscode"].includes(thread.source) ||
            ["atlas", "chatgpt"].includes(thread.source.custom);
        return (
          !thread.ephemeral &&
          selectedSource &&
          (!cwd || cwd.includes(thread.cwd)) &&
          (!providers.length || providers.includes(thread.modelProvider)) &&
          this.archivedThreads.has(thread.id) === (params.archived ?? false)
        );
      })
      .sort((left, right) => right.updatedAt - left.updatedAt);
    const end = offset + (params.limit ?? 20);
    return {
      data: threads.slice(offset, end),
      nextCursor: end < threads.length ? String(end) : null,
      backwardsCursor: null,
    };
  }

  async readThread(params: any): Promise<any> {
    this.calls.push({ method: "thread/read", params });
    const thread = this.threads.get(params.threadId);
    if (!thread) throw new NerdError("codex_rpc_error", "thread not found");
    if (thread.ephemeral && params.includeTurns) {
      throw new NerdError("codex_rpc_error", "ephemeral threads do not support includeTurns");
    }
    return { thread };
  }

  async listTurns(params: any): Promise<any> {
    this.calls.push({ method: "thread/turns/list", params });
    const thread = this.threads.get(params.threadId);
    if (!thread) throw new NerdError("codex_rpc_error", "thread not found");
    if (thread.ephemeral) {
      throw new NerdError("codex_rpc_error", "ephemeral threads do not support thread/turns/list");
    }
    const offset = Number(params.cursor ?? 0);
    const turns = [...(this.turns.get(params.threadId) ?? [])].reverse();
    const end = offset + (params.limit ?? turns.length);
    return {
      data: turns.slice(offset, end),
      nextCursor: end < turns.length ? String(end) : null,
      backwardsCursor: null,
    };
  }

  async listItems(params: any): Promise<any> {
    this.calls.push({ method: "thread/items/list", params });
    const thread = this.threads.get(params.threadId);
    if (thread?.ephemeral) {
      throw new NerdError("codex_rpc_error", "ephemeral threads do not support thread/items/list");
    }
    const turns = this.turns.get(params.threadId) ?? [];
    const selected = params.turnId ? turns.filter((turn: any) => turn.id === params.turnId) : turns;
    const data = selected.flatMap((turn: any) =>
      (this.turnItems.get(turn.id) ?? []).map((item: any) => ({
        turnId: turn.id,
        item,
        startedAtMs: item.startedAtMs ?? null,
        completedAtMs: item.completedAtMs ?? null,
      })),
    );
    if (params.sortDirection === "desc") data.reverse();
    const offset = Number(params.cursor ?? 0);
    const end = offset + (params.limit ?? data.length);
    return {
      data: data.slice(offset, end),
      nextCursor: end < data.length ? String(end) : null,
      backwardsCursor: null,
    };
  }

  async startTurn(params: any): Promise<any> {
    this.calls.push({ method: "turn/start", params });
    const turn = this.makeTurn(params.threadId);
    return { turn };
  }

  async steerTurn(params: any): Promise<void> {
    this.calls.push({ method: "turn/steer", params });
    if (this.steerError) throw this.steerError;
  }

  async interruptTurn(params: any): Promise<void> {
    this.calls.push({ method: "turn/interrupt", params });
    const turns = this.turns.get(params.threadId) ?? [];
    const turn = turns.find((entry) => entry.id === params.turnId);
    if (turn) {
      turn.status = "interrupted";
      turn.completedAt = Math.floor(Date.now() / 1000);
      turn.error = { message: "interrupted by test" };
      this.emit("turn/completed", { threadId: params.threadId, turn });
    }
  }

  async startReview(params: any): Promise<any> {
    this.calls.push({ method: "review/start", params });
    const turn = this.makeTurn(params.threadId);
    return { turn, reviewThreadId: params.threadId };
  }

  async listModels(_params?: any): Promise<any> {
    this.calls.push({ method: "model/list", params: _params ?? {} });
    return {
      data: this.models.map((model) => ({
        id: model.id,
        model: model.id,
        upgrade: null,
        upgradeInfo: null,
        availabilityNux: null,
        displayName: model.displayName,
        description: model.description,
        modelSpecialty: null,
        hidden: false,
        supportedReasoningEfforts: [
          { reasoningEffort: "low", description: "low" },
          { reasoningEffort: "high", description: "high" },
        ],
        defaultReasoningEffort: "high",
        inputModalities: ["text"],
        supportsPersonality: false,
        multiAgentVersion: null,
        additionalSpeedTiers: [],
        serviceTiers: [],
        defaultServiceTier: null,
        availableAccessPrograms: null,
        isDefault: model.isDefault ?? false,
      })),
      nextCursor: null,
    };
  }

  async close(): Promise<void> {
    this.calls.push({ method: "close", params: {} });
  }

  emit(method: string, params: unknown): void {
    this.notificationHandler?.({ method, params });
  }

  emitExit(code = 1): void {
    this.exitHandler?.({ code, signal: null });
  }

  async emitRequest(request: any): Promise<unknown> {
    return this.requestHandler
      ? this.requestHandler(request)
      : Promise.reject(new Error("no handler"));
  }

  makeTurn(threadId: string): any {
    const id = `00000000-0000-7000-8000-${String(this.nextTurn++).padStart(12, "0")}`;
    const turn = {
      id,
      rootTurnId: null,
      items: [],
      itemsView: "notLoaded",
      status: "inProgress",
      error: null,
      startedAt: Math.floor(Date.now() / 1000),
      completedAt: null,
      durationMs: null,
    };
    const turns = this.turns.get(threadId) ?? [];
    turns.push(turn);
    this.turns.set(threadId, turns);
    return turn;
  }

  completeTurn(
    threadId: string,
    turnId: string,
    options: {
      text?: string;
      commands?: Array<{ command: string; exitCode?: number | null; output?: string }>;
      files?: Array<{ path: string; kind?: string; diff?: string }>;
      status?: "completed" | "failed" | "interrupted";
    } = {},
  ): void {
    const turns = this.turns.get(threadId) ?? [];
    const turn = turns.find((entry) => entry.id === turnId);
    if (!turn) throw new Error(`no turn ${turnId}`);
    const items: any[] = [];
    if (options.text) {
      items.push({ id: `msg-${items.length}`, type: "agentMessage", text: options.text });
    }
    for (const command of options.commands ?? []) {
      items.push({
        id: `cmd-${items.length}`,
        type: "commandExecution",
        command: command.command,
        cwd: this.threads.get(threadId)?.cwd ?? "/tmp",
        processId: null,
        source: "agent",
        status: command.exitCode === 0 ? "completed" : "failed",
        commandActions: [],
        aggregatedOutput: command.output ?? null,
        exitCode: command.exitCode ?? 0,
        durationMs: 12,
      });
    }
    for (const file of options.files ?? []) {
      items.push({
        id: `file-${items.length}`,
        type: "fileChange",
        changes: [
          {
            path: file.path,
            kind: { type: file.kind ?? "update", move_path: null },
            diff: file.diff ?? "--- a\n+++ b\n",
          },
        ],
        status: "completed",
      });
    }
    turn.items = items;
    turn.itemsView = "full";
    turn.status = options.status ?? "completed";
    turn.completedAt = Math.floor(Date.now() / 1000);
    turn.durationMs = 100;
    this.turnItems.set(turn.id, items);
    this.emit("turn/completed", { threadId, turn });
  }
}
