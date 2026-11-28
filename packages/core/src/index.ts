export { AppServerClient, CLIENT_NAME } from "./app-server/client";
export { JsonRpcConnection, defaultSpawn } from "./app-server/connection";
export type { JsonRpcConnectionOptions, SpawnFn } from "./app-server/connection";
export { DEFAULTS, loadConfig } from "./config";
export type { NerdConfig } from "./config";
export { AbortError, asNerdError, NerdError } from "./errors";
export type { NerdErrorCode } from "./errors";
export { createLogger, silentLogger } from "./logger";
export type { LogContext, LogLevel, Logger, LoggerOptions } from "./logger";
export {
  DEFAULT_MODEL_ID,
  MODEL_ROUTING,
  modelRoutingFieldDescription,
  modelRoutingInstructions,
  modelRoutingTable,
  resolveModel,
  routingForModelId,
} from "./model-routing";
export type { ModelRoutingEntry, ModelTier, ResolvedModel } from "./model-routing";
export {
  buildDeveloperInstructions,
  buildTaskPrompt,
  getPreset,
  NERD_CONTRACT,
  PRESETS,
  SERVER_INSTRUCTIONS,
} from "./prompts";
export type { Preset } from "./prompts";
export { SessionManager } from "./session/manager";
export type { SessionManagerOptions } from "./session/manager";
export * from "./session/items";
export * from "./session/types";
export { findGitRoot, resolveWorkspace } from "./workspace";
export type { ResolveWorkspaceOptions, ResolvedWorkspace } from "./workspace";
