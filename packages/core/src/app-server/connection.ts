import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import readline from "node:readline";
import { NerdError } from "../errors";
import type { Logger } from "../logger";
import type { RpcErrorBody, RpcNotification, RpcRequest } from "../protocol";

export interface SpawnOptions {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
}

export type SpawnFn = (options: SpawnOptions) => ChildProcessWithoutNullStreams;

export const defaultSpawn: SpawnFn = ({ command, args, env, cwd }) =>
  spawn(command, args, {
    env,
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | undefined;
  method: string;
}

export interface JsonRpcConnectionOptions {
  spawnFn?: SpawnFn;
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  logger: Logger;
  defaultTimeoutMs?: number;
}

export type NotificationHandler = (notification: RpcNotification) => void;
export type RequestHandler = (request: RpcRequest) => Promise<unknown>;
export type ExitHandler = (info: { code: number | null; signal: NodeJS.Signals | null }) => void;

/**
 * Minimal JSON-RPC 2.0 client for the Codex app-server stdio transport.
 * One line in, one line out; no batching, no stdout logging.
 */
export class JsonRpcConnection {
  private readonly options: JsonRpcConnectionOptions;
  private child: ChildProcessWithoutNullStreams | null = null;
  private readonly pending = new Map<string | number, PendingRequest>();
  private nextId = 1;
  private notificationHandler: NotificationHandler | null = null;
  private requestHandler: RequestHandler | null = null;
  private exitHandler: ExitHandler | null = null;
  private closed = false;

  constructor(options: JsonRpcConnectionOptions) {
    this.options = options;
  }

  get isRunning(): boolean {
    return this.child !== null && !this.closed;
  }

  start(): void {
    if (this.child) return;
    const spawnFn = this.options.spawnFn ?? defaultSpawn;
    const child = spawnFn({
      command: this.options.command,
      args: this.options.args,
      env: this.options.env ?? process.env,
      ...(this.options.cwd ? { cwd: this.options.cwd } : {}),
    });
    this.child = child;
    this.closed = false;

    child.stdin.on("error", (error) => {
      this.options.logger.debug("codex app-server stdin error", { error: error.message });
    });

    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      if (line.length > 32 * 1024 * 1024) {
        this.options.logger.warn("ignoring oversized line from Codex app-server", {
          bytes: line.length,
        });
        return;
      }
      this.handleLine(line);
    });

    const stderrLines = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
    stderrLines.on("line", (line) => {
      if (!line.trim()) return;
      this.options.logger.debug("codex app-server stderr", { line: line.slice(0, 4000) });
    });

    const release = () => {
      if (this.child !== child) return false;
      this.closed = true;
      this.child = null;
      lines.close();
      stderrLines.close();
      return true;
    };

    child.on("error", (error) => {
      if (!release()) return;
      this.options.logger.error("failed to spawn codex app-server", { error: error.message });
      this.failAll(
        new NerdError("codex_not_installed", `Could not start Codex: ${error.message}`, {
          hint: "Install Codex and ensure `codex` is on PATH, or set CODEX_NERD_CODEX_BIN.",
        }),
      );
    });

    child.on("exit", (code, signal) => {
      this.options.logger.debug("codex app-server exited", { code, signal });
      const wasClosed = this.closed;
      if (!release()) return;
      if (!wasClosed) {
        this.failAll(
          new NerdError(
            "codex_crashed",
            `Codex app-server exited unexpectedly (code ${code ?? "null"}, signal ${signal ?? "null"}).`,
            {
              hint: "Run `codex-the-nerd doctor` and check the Codex CLI version and authentication.",
            },
          ),
        );
      }
      this.exitHandler?.({ code, signal });
    });
  }

  onNotification(handler: NotificationHandler): void {
    this.notificationHandler = handler;
  }

  onRequest(handler: RequestHandler): void {
    this.requestHandler = handler;
  }

  onExit(handler: ExitHandler): void {
    this.exitHandler = handler;
  }

  notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) });
  }

  request<TResult>(method: string, params: unknown, timeoutMs?: number): Promise<TResult> {
    if (!this.child || this.closed) {
      return Promise.reject(
        new NerdError("codex_crashed", "Codex app-server is not running.", {
          hint: "The server will try to restart on the next call; run doctor if this persists.",
        }),
      );
    }
    const id = this.nextId++;
    return new Promise<TResult>((resolve, reject) => {
      const timer =
        timeoutMs === 0
          ? undefined
          : setTimeout(
              () => {
                this.pending.delete(id);
                reject(
                  new NerdError("timeout", `Codex request timed out: ${method}`, {
                    details: {
                      method,
                      timeoutMs: timeoutMs ?? this.options.defaultTimeoutMs ?? 30_000,
                    },
                  }),
                );
              },
              timeoutMs ?? this.options.defaultTimeoutMs ?? 30_000,
            );
      if (timer) timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => resolve(value as TResult),
        reject,
        timer,
        method,
      });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  async close(graceMs = 1500): Promise<void> {
    if (!this.child) return;
    this.closed = true;
    const child = this.child;
    this.failAll(new NerdError("cancelled", "Codex app-server connection closed."));
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
    });
    child.stdin.end();
    child.kill("SIGTERM");
    const timeout = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, graceMs);
      timer.unref?.();
    });
    await Promise.race([exited, timeout]);
    if (this.child === child) {
      child.kill("SIGKILL");
      this.child = null;
    }
  }

  private write(message: unknown): void {
    const child = this.child;
    if (!child || this.closed) return;
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch (error) {
      this.options.logger.error("failed to write to Codex app-server", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      this.options.logger.warn("ignoring non-JSON line from Codex app-server", {
        line: trimmed.slice(0, 500),
      });
      return;
    }

    if (typeof message.id === "string" || typeof message.id === "number") {
      if (typeof message.method === "string") {
        this.handleServerRequest({
          id: message.id,
          method: message.method,
          params: message.params,
        });
        return;
      }
      this.handleResponse(message);
      return;
    }

    if (typeof message.method === "string") {
      this.notificationHandler?.({ method: message.method, params: message.params });
    }
  }

  private handleResponse(message: Record<string, unknown>): void {
    const id = message.id as string | number;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    if (pending.timer) clearTimeout(pending.timer);

    if (message.error) {
      const error = message.error as RpcErrorBody;
      const detail =
        error.data === undefined ? "" : ` ${JSON.stringify(error.data).slice(0, 2000)}`;
      pending.reject(
        new NerdError(
          "codex_rpc_error",
          `Codex ${pending.method} failed: ${error.message}${detail}`,
          {
            details: error,
          },
        ),
      );
      return;
    }
    pending.resolve(message.result);
  }

  private handleServerRequest(request: RpcRequest): void {
    const handler = this.requestHandler;
    if (!handler) {
      this.write({
        jsonrpc: "2.0",
        id: request.id,
        error: { code: -32601, message: `No handler for server request: ${request.method}` },
      });
      return;
    }
    void handler(request)
      .then((result) => {
        this.write({ jsonrpc: "2.0", id: request.id, result: result ?? {} });
      })
      .catch((error: unknown) => {
        const nerdError = error instanceof NerdError ? error : null;
        this.write({
          jsonrpc: "2.0",
          id: request.id,
          error: {
            code: -32000,
            message: nerdError?.message ?? (error instanceof Error ? error.message : String(error)),
            ...(nerdError?.details !== undefined ? { data: nerdError.details } : {}),
          },
        });
      });
  }

  private failAll(error: NerdError): void {
    for (const [id, pending] of this.pending) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }
}
