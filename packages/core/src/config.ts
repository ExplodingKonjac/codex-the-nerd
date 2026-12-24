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
  /** True when CODEX_NERD_DEFAULT_MODEL was explicitly configured in the environment. */
  defaultModelExplicit: boolean;
  /** Persistent JSON file storing analyzed Codex models and user routing overrides. */
  modelConfigPath: string;
  /** Hours before re-checking the live Codex model catalog. */
  modelCatalogTtlHours: number;
  /** Allow an ephemeral Codex session to analyze unknown/low-confidence models. */
  llmModelAnalysis: boolean;
  requireGit: boolean;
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
  requestTimeoutMs: 30_000,
  modelCatalogTtlHours: 24,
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

function defaultModelConfigPath(env: NodeJS.ProcessEnv): string {
  const explicit = readString(env, "CODEX_NERD_MODEL_CONFIG");
  if (explicit) return path.resolve(explicit);
  const xdg = readString(env, "XDG_CONFIG_HOME");
  if (xdg) return path.join(xdg, "codex-the-nerd", "models.json");
  return path.join(os.homedir(), ".config", "codex-the-nerd", "models.json");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NerdConfig {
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
  const defaultModelRaw = readString(env, "CODEX_NERD_DEFAULT_MODEL");

  return {
    codexBin: readString(env, "CODEX_NERD_CODEX_BIN") ?? "codex",
    codexArgs: ["app-server", "--listen", "stdio://"],
    ...(readString(env, "CODEX_HOME") ? { codexHome: readString(env, "CODEX_HOME") } : {}),
    defaultModel: defaultModelRaw ?? DEFAULT_MODEL_ID,
    defaultModelExplicit: Boolean(defaultModelRaw),
    modelConfigPath: defaultModelConfigPath(env),
    modelCatalogTtlHours: readInt(
      env,
      "CODEX_NERD_MODEL_CATALOG_TTL_HOURS",
      DEFAULTS.modelCatalogTtlHours,
      0,
      8_760,
    ),
    llmModelAnalysis: readBool(env, "CODEX_NERD_LLM_MODEL_ANALYSIS", true),
    requireGit: readBool(env, "CODEX_NERD_REQUIRE_GIT", true),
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
