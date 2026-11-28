/**
 * Re-exports of the vendored `codex app-server` protocol types.
 *
 * Regenerate with `pnpm gen:protocol` against the pinned Codex CLI version.
 * The generated files are intentionally committed: the app-server protocol is
 * experimental, so we review its drift like source code.
 */
export type { InitializeParams } from "./generated/InitializeParams";
export type { InitializeResponse } from "./generated/InitializeResponse";
export type { InitializeCapabilities } from "./generated/InitializeCapabilities";
export type { ClientInfo } from "./generated/ClientInfo";
export type { JsonValue } from "./generated/serde_json/JsonValue";
export type { AbsolutePathBuf } from "./generated/AbsolutePathBuf";
export type { ReasoningEffort } from "./generated/ReasoningEffort";

export type { Thread } from "./generated/v2/Thread";
export type { Turn } from "./generated/v2/Turn";
export type { ThreadItem } from "./generated/v2/ThreadItem";
export type { ThreadItemEntry } from "./generated/v2/ThreadItemEntry";
export type { ThreadStatus } from "./generated/v2/ThreadStatus";
export type { ThreadActiveFlag } from "./generated/v2/ThreadActiveFlag";
export type { ThreadTokenUsage } from "./generated/v2/ThreadTokenUsage";
export type { TurnStatus } from "./generated/v2/TurnStatus";
export type { TurnError } from "./generated/v2/TurnError";
export type { TurnItemsView } from "./generated/v2/TurnItemsView";
export type { CommandExecutionStatus } from "./generated/v2/CommandExecutionStatus";
export type { FileUpdateChange } from "./generated/v2/FileUpdateChange";
export type { PatchChangeKind } from "./generated/v2/PatchChangeKind";
export type { UserInput } from "./generated/v2/UserInput";
export type { SandboxMode } from "./generated/v2/SandboxMode";
export type { AskForApproval } from "./generated/v2/AskForApproval";
export type { ApprovalsReviewer } from "./generated/v2/ApprovalsReviewer";
export type { Model } from "./generated/v2/Model";
export type { ModelListResponse } from "./generated/v2/ModelListResponse";
export type { ReviewTarget } from "./generated/v2/ReviewTarget";
export type { ThreadSourceKind } from "./generated/v2/ThreadSourceKind";
export type { ThreadSortKey } from "./generated/v2/ThreadSortKey";

export type { ThreadStartParams } from "./generated/v2/ThreadStartParams";
export type { ThreadStartResponse } from "./generated/v2/ThreadStartResponse";
export type { ThreadResumeParams } from "./generated/v2/ThreadResumeParams";
export type { ThreadResumeResponse } from "./generated/v2/ThreadResumeResponse";
export type { ThreadForkParams } from "./generated/v2/ThreadForkParams";
export type { ThreadForkResponse } from "./generated/v2/ThreadForkResponse";
export type { ThreadArchiveParams } from "./generated/v2/ThreadArchiveParams";
export type { ThreadDeleteParams } from "./generated/v2/ThreadDeleteParams";
export type { ThreadUnsubscribeParams } from "./generated/v2/ThreadUnsubscribeParams";
export type { ThreadSetNameParams } from "./generated/v2/ThreadSetNameParams";
export type { ThreadListParams } from "./generated/v2/ThreadListParams";
export type { ThreadListResponse } from "./generated/v2/ThreadListResponse";
export type { ThreadReadParams } from "./generated/v2/ThreadReadParams";
export type { ThreadReadResponse } from "./generated/v2/ThreadReadResponse";
export type { ThreadTurnsListParams } from "./generated/v2/ThreadTurnsListParams";
export type { ThreadTurnsListResponse } from "./generated/v2/ThreadTurnsListResponse";
export type { ThreadItemsListParams } from "./generated/v2/ThreadItemsListParams";
export type { ThreadItemsListResponse } from "./generated/v2/ThreadItemsListResponse";
export type { TurnStartParams } from "./generated/v2/TurnStartParams";
export type { TurnStartResponse } from "./generated/v2/TurnStartResponse";
export type { TurnSteerParams } from "./generated/v2/TurnSteerParams";
export type { TurnInterruptParams } from "./generated/v2/TurnInterruptParams";
export type { ReviewStartParams } from "./generated/v2/ReviewStartParams";
export type { ReviewStartResponse } from "./generated/v2/ReviewStartResponse";
export type { ModelListParams } from "./generated/v2/ModelListParams";

export type { ThreadStatusChangedNotification } from "./generated/v2/ThreadStatusChangedNotification";
export type { ThreadStartedNotification } from "./generated/v2/ThreadStartedNotification";
export type { ThreadTokenUsageUpdatedNotification } from "./generated/v2/ThreadTokenUsageUpdatedNotification";
export type { ThreadClosedNotification } from "./generated/v2/ThreadClosedNotification";
export type { TurnStartedNotification } from "./generated/v2/TurnStartedNotification";
export type { TurnCompletedNotification } from "./generated/v2/TurnCompletedNotification";
export type { ItemStartedNotification } from "./generated/v2/ItemStartedNotification";
export type { ItemCompletedNotification } from "./generated/v2/ItemCompletedNotification";
export type { AgentMessageDeltaNotification } from "./generated/v2/AgentMessageDeltaNotification";
export type { TurnDiffUpdatedNotification } from "./generated/v2/TurnDiffUpdatedNotification";
export type { ErrorNotification } from "./generated/v2/ErrorNotification";

/** Loose wire shapes: the app-server method set evolves, so handlers narrow defensively. */
export interface RpcNotification {
  method: string;
  params?: unknown;
}

export interface RpcRequest {
  id: string | number;
  method: string;
  params?: unknown;
}

export interface RpcErrorBody {
  code: number;
  message: string;
  data?: unknown;
}
