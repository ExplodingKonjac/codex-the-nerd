export { AppServerClient, CLIENT_NAME } from "./app-server/client";
export type { JsonRpcConnectionOptions, SpawnFn } from "./app-server/connection";
export { defaultSpawn, JsonRpcConnection } from "./app-server/connection";
export type { NerdConfig } from "./config";
export { DEFAULTS, loadConfig } from "./config";
export type { NerdErrorCode } from "./errors";
export { AbortError, asNerdError, NerdError } from "./errors";
export type { LogContext, Logger, LoggerOptions, LogLevel } from "./logger";
export { createLogger, silentLogger } from "./logger";
export type { ModelRoutingEntry, ModelTier, ResolvedModel } from "./model-routing";
export {
  DEFAULT_MODEL_ID,
  MODEL_ROUTING,
  modelRoutingFieldDescription,
  modelRoutingInstructions,
  modelRoutingTable,
  resolveModel,
  routingForModelId,
} from "./model-routing";
export type { Preset } from "./prompts";
export {
  buildDeveloperInstructions,
  buildTaskPrompt,
  getPreset,
  NERD_CONTRACT,
  PRESETS,
  SERVER_INSTRUCTIONS,
} from "./prompts";
export * from "./session/items";
export type { SessionManagerOptions } from "./session/manager";
export { SessionManager } from "./session/manager";
export * from "./session/types";
export type { ResolvedWorkspace, ResolveWorkspaceOptions } from "./workspace";
export { findGitRoot, resolveWorkspace } from "./workspace";
