import { NerdError } from "../errors";
import type { Logger } from "../logger";
import type {
  InitializeParams,
  InitializeResponse,
  ModelListParams,
  ModelListResponse,
  ReviewStartParams,
  ReviewStartResponse,
  RpcNotification,
  RpcRequest,
  ThreadArchiveParams,
  ThreadDeleteParams,
  ThreadForkParams,
  ThreadForkResponse,
  ThreadItemsListParams,
  ThreadItemsListResponse,
  ThreadListParams,
  ThreadListResponse,
  ThreadReadParams,
  ThreadReadResponse,
  ThreadResumeParams,
  ThreadResumeResponse,
  ThreadSetNameParams,
  ThreadStartParams,
  ThreadStartResponse,
  ThreadTurnsListParams,
  ThreadTurnsListResponse,
  ThreadUnsubscribeParams,
  TurnInterruptParams,
  TurnStartParams,
  TurnStartResponse,
  TurnSteerParams,
} from "../protocol";
import type { GetAccountResponse } from "../protocol/generated/v2/GetAccountResponse";
import { JsonRpcConnection, type JsonRpcConnectionOptions, type SpawnFn } from "./connection";

export interface AppServerClientOptions {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
  logger: Logger;
  clientVersion: string;
  requestTimeoutMs?: number;
  spawnFn?: SpawnFn;
}

export const CLIENT_NAME = "codex-the-nerd";

/**
 * Typed, lifecycle-aware facade over the Codex app-server JSON-RPC surface.
 * Methods used by codex-the-nerd are explicit; unknown future methods can be
 * called through `rawRequest`.
 */
export class AppServerClient {
  private readonly connection: JsonRpcConnection;
  private readonly logger: Logger;
  private readonly clientVersion: string;
  private initializePromise: Promise<InitializeResponse> | null = null;
  private initialized = false;
  private serverInfo: InitializeResponse | null = null;
  private exitListeners: Array<
    (info: { code: number | null; signal: NodeJS.Signals | null }) => void
  > = [];

  constructor(options: AppServerClientOptions) {
    this.logger = options.logger;
    this.clientVersion = options.clientVersion;
    const connectionOptions: JsonRpcConnectionOptions = {
      command: options.command,
      args: options.args,
      env: options.env,
      logger: options.logger,
      defaultTimeoutMs: options.requestTimeoutMs,
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.spawnFn ? { spawnFn: options.spawnFn } : {}),
    };
    this.connection = new JsonRpcConnection(connectionOptions);
    this.connection.onExit((info) => {
      this.initialized = false;
      this.initializePromise = null;
      for (const listener of this.exitListeners) listener(info);
    });
  }

  get info(): InitializeResponse | null {
    return this.serverInfo;
  }

  get isRunning(): boolean {
    return this.connection.isRunning && this.initialized;
  }

  onNotification(handler: (notification: RpcNotification) => void): void {
    this.connection.onNotification(handler);
  }

  onServerRequest(handler: (request: RpcRequest) => Promise<unknown>): void {
    this.connection.onRequest(handler);
  }

  onExit(handler: (info: { code: number | null; signal: NodeJS.Signals | null }) => void): void {
    this.exitListeners.push(handler);
  }

  async ensureStarted(): Promise<InitializeResponse> {
    if (this.initialized && this.serverInfo) return this.serverInfo;
    if (!this.initializePromise) {
      this.initializePromise = this.startAndInitialize().catch((error: unknown) => {
        this.initializePromise = null;
        throw error;
      });
    }
    return this.initializePromise;
  }

  private async startAndInitialize(): Promise<InitializeResponse> {
    this.connection.start();
    const params: InitializeParams = {
      clientInfo: {
        name: CLIENT_NAME,
        title: "codex-the-nerd",
        version: this.clientVersion,
      },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
      },
    };
    const response = await this.connection.request<InitializeResponse>("initialize", params);
    this.connection.notify("initialized");
    this.initialized = true;
    this.serverInfo = response;
    this.logger.info("Codex app-server initialized", {
      userAgent: response.userAgent,
      codexHome: response.codexHome,
      platform: response.platformOs,
    });
    return response;
  }

  async restart(): Promise<InitializeResponse> {
    await this.connection.close();
    this.initialized = false;
    this.initializePromise = null;
    this.serverInfo = null;
    return this.ensureStarted();
  }

  async close(): Promise<void> {
    this.initialized = false;
    this.initializePromise = null;
    await this.connection.close();
  }

  async startThread(params: ThreadStartParams): Promise<ThreadStartResponse> {
    return this.request<ThreadStartResponse>("thread/start", params);
  }

  async resumeThread(params: ThreadResumeParams): Promise<ThreadResumeResponse> {
    return this.request<ThreadResumeResponse>("thread/resume", params);
  }

  async forkThread(params: ThreadForkParams): Promise<ThreadForkResponse> {
    return this.request<ThreadForkResponse>("thread/fork", params);
  }

  async archiveThread(params: ThreadArchiveParams): Promise<void> {
    await this.request("thread/archive", params);
  }

  async deleteThread(params: ThreadDeleteParams): Promise<void> {
    await this.request("thread/delete", params);
  }

  async unsubscribeThread(params: ThreadUnsubscribeParams): Promise<void> {
    await this.request("thread/unsubscribe", params);
  }

  async setThreadName(params: ThreadSetNameParams): Promise<void> {
    await this.request("thread/name/set", params);
  }

  async listThreads(params: ThreadListParams): Promise<ThreadListResponse> {
    return this.request<ThreadListResponse>("thread/list", params);
  }

  async readThread(params: ThreadReadParams): Promise<ThreadReadResponse> {
    return this.request<ThreadReadResponse>("thread/read", params);
  }

  async listTurns(params: ThreadTurnsListParams): Promise<ThreadTurnsListResponse> {
    return this.request<ThreadTurnsListResponse>("thread/turns/list", params);
  }

  async listItems(params: ThreadItemsListParams): Promise<ThreadItemsListResponse> {
    return this.request<ThreadItemsListResponse>("thread/items/list", params);
  }

  async startTurn(params: TurnStartParams): Promise<TurnStartResponse> {
    return this.request<TurnStartResponse>("turn/start", params);
  }

  async steerTurn(params: TurnSteerParams): Promise<void> {
    await this.request("turn/steer", params);
  }

  async interruptTurn(params: TurnInterruptParams): Promise<void> {
    await this.request("turn/interrupt", params);
  }

  async startReview(params: ReviewStartParams): Promise<ReviewStartResponse> {
    return this.request<ReviewStartResponse>("review/start", params);
  }

  async listModels(params: ModelListParams = {}): Promise<ModelListResponse> {
    return this.request<ModelListResponse>("model/list", params);
  }

  async readAccount(): Promise<GetAccountResponse> {
    return this.request<GetAccountResponse>("account/read", {});
  }

  async rawRequest<TResult = unknown>(
    method: string,
    params: unknown,
    timeoutMs?: number,
  ): Promise<TResult> {
    return this.request<TResult>(method, params, timeoutMs);
  }

  private async request<TResult = unknown>(
    method: string,
    params: unknown,
    timeoutMs?: number,
  ): Promise<TResult> {
    await this.ensureStarted();
    try {
      return await this.connection.request<TResult>(method, params, timeoutMs);
    } catch (error) {
      if (error instanceof NerdError && error.code === "codex_rpc_error") {
        const message = error.message.toLowerCase();
        const rpcCode = (error.details as { code?: number } | undefined)?.code;
        if (/unauthorized|not logged in|login|authentication|401/.test(message)) {
          throw new NerdError("codex_not_authenticated", error.message, {
            hint: "Run `codex login` (or fix the configured Codex provider credentials) and retry.",
            details: error.details,
          });
        }
        if (rpcCode === -32601) {
          throw new NerdError("codex_unsupported", error.message, {
            hint: "The installed Codex CLI does not support this app-server method. Upgrade Codex, or pin a supported 0.172.x build.",
            details: error.details,
          });
        }
      }
      throw error;
    }
  }
}
