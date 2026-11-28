import os from "node:os";
import path from "node:path";
import type { LogLevel } from "./logger";
import { DEFAULT_MODEL_ID } from "./model-routing";

export interface NerdConfig {
  /** Codex executable; defaults to `codex` on PATH. */
  codexBin: string;
  /** Arguments used to launch the app-server transport. */
  codexArgs: string[];
  /** Passed through to the child; `CODEX_HOME` is inherited by default. */
  codexHome?: string;
  defaultModel: string;
  allowedRoots: string[];
  requireGit: boolean;
  maxSessions: number;
  waitDefaultSeconds: number;
  waitMaxSeconds: number;
  maxTurnMinutes: number | null;
  allowDanger: boolean;
  logLevel: LogLevel;
  logFormat: "text" | "json";
  stateDir: string;
  workspace?: string;
  requestTimeoutMs: number;
}

export const DEFAULTS = {
  waitDefaultSeconds: 60,
  waitMaxSeconds: 300,
  maxSessions: 4,
  requestTimeoutMs: 30_000,
} as const;

function readString(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

function readInt(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = readString(env, key);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function readBool(env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const raw = readString(env, key)?.toLowerCase();
  if (!raw) return fallback;
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  return fallback;
}

function defaultStateDir(env: NodeJS.ProcessEnv): string {
  const explicit = readString(env, "CODEX_NERD_STATE_DIR");
  if (explicit) return path.resolve(explicit);
  const xdg = readString(env, "XDG_STATE_HOME");
  if (xdg) return path.join(xdg, "codex-the-nerd");
  return path.join(os.homedir(), ".local", "state", "codex-the-nerd");
}

function defaultRoots(env: NodeJS.ProcessEnv, cwd: string): string[] {
  const candidates = [
    readString(env, "CODEX_NERD_WORKSPACE"),
    readString(env, "CLAUDE_PROJECT_DIR"),
    cwd,
  ].filter((value): value is string => Boolean(value));
  return [...new Set(candidates.map((value) => path.resolve(value)))];
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): NerdConfig {
  const rawRoots = readString(env, "CODEX_NERD_ALLOWED_ROOTS");
  const allowedRoots = rawRoots
    ? rawRoots
        .split(path.delimiter)
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => (entry === "*" ? entry : path.resolve(entry)))
    : defaultRoots(env, cwd);

  const logLevelRaw = readString(env, "CODEX_NERD_LOG")?.toLowerCase();
  const logLevel: LogLevel = ["error", "warn", "info", "debug"].includes(logLevelRaw ?? "")
    ? (logLevelRaw as LogLevel)
    : "warn";

  const waitDefaultSeconds = readInt(
    env,
    "CODEX_NERD_WAIT_DEFAULT_SECONDS",
    DEFAULTS.waitDefaultSeconds,
    0,
    3600,
  );
  const waitMaxSeconds = readInt(
    env,
    "CODEX_NERD_WAIT_MAX_SECONDS",
    DEFAULTS.waitMaxSeconds,
    waitDefaultSeconds,
    3600,
  );

  const maxTurnRaw = readString(env, "CODEX_NERD_MAX_TURN_MINUTES");
  const maxTurnMinutes = maxTurnRaw ? readInt(env, "CODEX_NERD_MAX_TURN_MINUTES", 0, 0, 10_080) : 0;

  return {
    codexBin: readString(env, "CODEX_NERD_CODEX_BIN") ?? "codex",
    codexArgs: ["app-server", "--listen", "stdio://"],
    ...(readString(env, "CODEX_HOME") ? { codexHome: readString(env, "CODEX_HOME") } : {}),
    defaultModel: readString(env, "CODEX_NERD_DEFAULT_MODEL") ?? DEFAULT_MODEL_ID,
    allowedRoots,
    requireGit: readBool(env, "CODEX_NERD_REQUIRE_GIT", true),
    maxSessions: readInt(env, "CODEX_NERD_MAX_SESSIONS", DEFAULTS.maxSessions, 1, 32),
    waitDefaultSeconds,
    waitMaxSeconds,
    maxTurnMinutes: maxTurnMinutes > 0 ? maxTurnMinutes : null,
    allowDanger: readBool(env, "CODEX_NERD_ALLOW_DANGER", false),
    logLevel,
    logFormat: readString(env, "CODEX_NERD_LOG_FORMAT") === "json" ? "json" : "text",
    stateDir: defaultStateDir(env),
    ...(readString(env, "CODEX_NERD_WORKSPACE")
      ? { workspace: path.resolve(readString(env, "CODEX_NERD_WORKSPACE") as string) }
      : {}),
    requestTimeoutMs: readInt(
      env,
      "CODEX_NERD_REQUEST_TIMEOUT_MS",
      DEFAULTS.requestTimeoutMs,
      1_000,
      120_000,
    ),
  };
}
