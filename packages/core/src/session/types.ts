import type { ThreadItem } from "../protocol";

export type SessionStatus = "idle" | "active" | "systemError" | "notLoaded" | "closed";
export type ApprovalMode = "auto_review" | "never";
export type WaitState = "completed" | "failed" | "interrupted" | "running" | "cancelled";
export type TaskMode = "auto" | "new" | "steer";
export type ChangeScope = "turn" | "session";

export interface UsageBreakdown {
  total_tokens: number;
  input_tokens: number;
  cached_input_tokens: number;
  cache_write_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
}

export interface UsageSummary {
  last: UsageBreakdown;
  total: UsageBreakdown;
  model_context_window: number | null;
}

export interface ApprovalNote {
  kind: "command" | "file_change" | "permissions" | "user_input" | "elicitation" | "other";
  reason: string;
  command?: string;
  cwd?: string;
  requested_at: string;
}

export interface CommandEvidence {
  command: string;
  cwd?: string;
  status: string;
  exit_code: number | null;
  duration_ms: number | null;
  output_preview?: string;
}

export interface FileChangeEvidence {
  path: string;
  kind: string;
  diff_preview?: string;
}

export interface TurnSnapshot {
  turn_id: string;
  state: WaitState;
  started_at: string | null;
  completed_at: string | null;
  duration_ms: number | null;
  report: string | null;
  error: string | null;
  changed_files: string[];
  evidence: CommandEvidence[];
  structured?: unknown;
  structured_error?: string;
  incomplete?: boolean;
}

export interface WaitResult extends TurnSnapshot {
  session_id: string;
  next: "call_wait_again" | "done";
  usage: UsageSummary | null;
  warnings: string[];
}

export interface SessionSnapshot {
  session_id: string;
  workspace: string;
  git_root: string | null;
  model: {
    id: string;
    label: string | null;
    tier: string | null;
  };
  sandbox: string;
  approvals: ApprovalMode;
  reasoning_effort: string | null;
  status: SessionStatus;
  active_turn_id: string | null;
  title: string | null;
  preview: string | null;
  created_at: string;
  updated_at: string;
  ephemeral: boolean;
  managed: boolean;
  usage: UsageSummary | null;
  pending_approval: ApprovalNote | null;
  warnings: string[];
  last_turn: TurnSnapshot | null;
}

export interface SessionSummary {
  session_id: string;
  workspace: string;
  model: {
    id: string;
    label: string | null;
    tier: string | null;
  };
  status: SessionStatus;
  title: string | null;
  preview: string | null;
  created_at: string;
  updated_at: string;
  ephemeral: boolean;
  managed: boolean;
  usage: UsageSummary | null;
}

export interface ListSessionsResult {
  sessions: SessionSummary[];
  next_cursor: string | null;
}

export interface TranscriptEntry {
  turn_id: string;
  item_id: string;
  type: string;
  role?: string;
  text?: string;
  command?: string;
  cwd?: string;
  status?: string;
  exit_code?: number | null;
  path?: string;
  diff?: string;
  tool?: string;
  server?: string;
  summary?: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface TranscriptPage {
  session_id: string;
  items: TranscriptEntry[];
  next_cursor: string | null;
}

export interface ChangeFile {
  path: string;
  kind: string;
  diff: string;
}

export interface ChangeSet {
  session_id: string;
  turn_id: string | null;
  scope: ChangeScope;
  files: ChangeFile[];
  diff: string | null;
  truncated: boolean;
}

export interface StartSessionOptions {
  workspace?: string;
  title?: string;
  model?: string;
  /** Skip legacy alias expansion when the caller already resolved an exact model ID. */
  exactModel?: boolean;
  reasoningEffort?: string;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  approvals?: ApprovalMode;
  ephemeral?: boolean;
}

export interface SendTaskOptions {
  task: string;
  access?: "read-only" | "workspace-write";
  outputSchema?: unknown;
  model?: string;
  reasoningEffort?: string;
  mode?: TaskMode;
  images?: string[];
}

export interface WaitOptions {
  turnId?: string;
  timeoutSeconds?: number;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

export interface ListSessionsOptions {
  workspace?: string;
  managedOnly?: boolean;
  includeArchived?: boolean;
  limit?: number;
}

export interface TranscriptOptions {
  turnId?: string;
  cursor?: string;
  limit?: number;
  includeReasoning?: boolean;
}

export interface ChangesOptions {
  turnId?: string;
  scope?: ChangeScope;
  path?: string;
}

export interface ReviewOptions {
  target:
    | { type: "uncommittedChanges" }
    | { type: "baseBranch"; branch: string }
    | { type: "commit"; sha: string; title?: string | null }
    | { type: "custom"; instructions: string };
}

export interface TurnState {
  id: string;
  status: "inProgress" | "completed" | "failed" | "interrupted";
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
  report: string | null;
  finalAnswer?: { text: string; explicit: boolean };
  error: string | null;
  items: ThreadItem[];
  itemsView: string;
  diff: string | null;
  hydrated: boolean;
  outputSchema?: unknown;
  lastStep: string | null;
  warnings: string[];
}

export interface ManagedSession {
  threadId: string;
  workspace: string;
  gitRoot: string | null;
  modelId: string;
  modelLabel: string | null;
  modelTier: string | null;
  sandbox: string;
  approvals: ApprovalMode;
  defaultEffort: string | null;
  status: SessionStatus;
  activeTurnId: string | null;
  title: string | null;
  preview: string | null;
  createdAt: number;
  updatedAt: number;
  ephemeral: boolean;
  threadSource: string | null;
  turns: Map<string, TurnState>;
  lastTurnId: string | null;
  usage: UsageSummary | null;
  pendingApproval: ApprovalNote | null;
  warnings: string[];
  turnTimer?: NodeJS.Timeout;
}
