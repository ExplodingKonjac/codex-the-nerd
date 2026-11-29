export type NerdErrorCode =
  | "invalid_input"
  | "workspace_not_allowed"
  | "workspace_not_found"
  | "workspace_not_git"
  | "session_not_found"
  | "subagent_not_found"
  | "state_store_error"
  | "submission_uncertain"
  | "turn_conflict"
  | "turn_not_found"
  | "codex_not_installed"
  | "codex_unsupported"
  | "codex_not_authenticated"
  | "codex_crashed"
  | "codex_rpc_error"
  | "approval_blocked"
  | "timeout"
  | "cancelled"
  | "unsupported"
  | "internal";

export class NerdError extends Error {
  readonly code: NerdErrorCode;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(
    code: NerdErrorCode,
    message: string,
    options: { hint?: string; details?: unknown } = {},
  ) {
    super(message);
    this.name = "NerdError";
    this.code = code;
    this.hint = options.hint;
    this.details = options.details;
  }

  toPayload(): { code: NerdErrorCode; message: string; hint?: string; details?: unknown } {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }

  toText(): string {
    return this.hint ? `${this.message}\nHint: ${this.hint}` : this.message;
  }
}

export function asNerdError(error: unknown): NerdError {
  if (error instanceof NerdError) return error;
  if (error instanceof Error) {
    return new NerdError("internal", error.message);
  }
  return new NerdError("internal", String(error));
}

export class AbortError extends Error {
  constructor(message = "Operation cancelled") {
    super(message);
    this.name = "AbortError";
  }
}
