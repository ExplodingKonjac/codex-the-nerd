import type {
  ChangeSet,
  SessionSnapshot,
  SessionSummary,
  TranscriptPage,
  WaitResult,
} from "@codex-the-nerd/core";

function line(label: string, value: string | number | null | undefined): string {
  return `${label}: ${value ?? "—"}`;
}

export function renderSession(snapshot: SessionSnapshot): string {
  const lines = [
    `Session ${snapshot.session_id}`,
    line("Workspace", snapshot.workspace),
    line(
      "Model",
      `${snapshot.model.label ?? snapshot.model.id}${snapshot.model.tier ? ` [${snapshot.model.tier}]` : ""}`,
    ),
    line("Sandbox", snapshot.sandbox),
    line("Approvals", snapshot.approvals),
    line("Default reasoning effort", snapshot.reasoning_effort),
    line("Status", snapshot.status),
    line("Active turn", snapshot.active_turn_id),
    line("Title", snapshot.title),
  ];
  if (snapshot.usage) {
    lines.push(
      line(
        "Usage",
        `${snapshot.usage.total.total_tokens} total tokens (${snapshot.usage.total.input_tokens} in / ${snapshot.usage.total.output_tokens} out)`,
      ),
    );
  }
  if (snapshot.pending_approval) {
    lines.push(
      line(
        "Pending approval",
        `${snapshot.pending_approval.kind}: ${snapshot.pending_approval.command ?? snapshot.pending_approval.reason}`,
      ),
    );
  }
  if (snapshot.warnings.length) {
    lines.push("", "Warnings:", ...snapshot.warnings.map((warning) => `- ${warning}`));
  }
  if (snapshot.last_turn) {
    lines.push(
      "",
      `Last turn ${snapshot.last_turn.turn_id}: ${snapshot.last_turn.state}`,
      snapshot.last_turn.report
        ? snapshot.last_turn.report.slice(0, 1_500)
        : (snapshot.last_turn.error ?? "(no report captured)"),
    );
  }
  return lines.join("\n");
}

export function renderSessionList(sessions: SessionSummary[], nextCursor: string | null): string {
  if (!sessions.length) return "No sessions found in this workspace.";
  const lines = sessions.map((session) => {
    const title = session.title ?? session.preview ?? "(untitled)";
    return `- ${session.session_id} · ${session.status} · ${session.model.label ?? session.model.id} · ${title.slice(0, 100)} · updated ${session.updated_at}`;
  });
  if (nextCursor) lines.push("", `Next cursor: ${nextCursor}`);
  return lines.join("\n");
}

export function renderWait(result: WaitResult): string {
  const lines = [`Turn ${result.turn_id}: ${result.state}`];
  if (result.report) {
    lines.push("", result.report);
  }
  if (result.structured !== undefined) {
    lines.push(
      "",
      "Structured result:",
      "```json",
      JSON.stringify(result.structured, null, 2),
      "```",
    );
  }
  if (result.structured_error) {
    lines.push("", `Structured result could not be parsed: ${result.structured_error}`);
  }
  if (result.error) lines.push("", `Error: ${result.error}`);
  if (result.changed_files.length) {
    lines.push("", `Changed files (${result.changed_files.length}):`);
    lines.push(...result.changed_files.slice(0, 50).map((path) => `- ${path}`));
  }
  if (result.evidence.length) {
    lines.push("", "Evidence (commands observed):");
    for (const evidence of result.evidence.slice(0, 30)) {
      const exit = evidence.exit_code == null ? "no exit code" : `exit ${evidence.exit_code}`;
      lines.push(`- \`${evidence.command.slice(0, 200)}\` — ${evidence.status}, ${exit}`);
      if (evidence.output_preview) {
        lines.push(
          `  ${evidence.output_preview.split("\n").slice(0, 6).join("\n  ").slice(0, 800)}`,
        );
      }
    }
  }
  if (result.warnings.length) {
    lines.push("", "Warnings:", ...result.warnings.map((warning) => `- ${warning}`));
  }
  if (result.next === "call_wait_again") {
    lines.push(
      "",
      "Still running. Call wait_for_turn again (or inspect progress with get_session).",
    );
  }
  return lines.join("\n");
}

export function renderTranscript(page: TranscriptPage): string {
  if (!page.items.length) return "Transcript is empty.";
  const lines = page.items.map((item) => {
    const prefix = `[${item.type}${item.role ? `:${item.role}` : ""}]`;
    const body =
      item.text ??
      item.summary ??
      (item.command ? `$ ${item.command}` : undefined) ??
      (item.path ? `${item.path}` : "");
    ("");
    return `${prefix} ${body.replace(/\n/g, "\n  ").slice(0, 1_500)}`;
  });
  if (page.next_cursor) lines.push("", `Next cursor: ${page.next_cursor}`);
  return lines.join("\n");
}

export function renderChanges(changes: ChangeSet): string {
  if (!changes.files.length) return "No file changes recorded for this scope.";
  const lines = [
    `Scope: ${changes.scope}${changes.turn_id ? ` · turn ${changes.turn_id}` : ""}`,
    `Files: ${changes.files.length}${changes.truncated ? " (output truncated)" : ""}`,
    "",
    ...changes.files.map((file) => `- ${file.kind}: ${file.path}`),
  ];
  if (changes.diff) {
    lines.push("", "```diff", changes.diff, "```");
  }
  return lines.join("\n");
}

export function renderModels(result: {
  default_model: string;
  models: Array<{
    id: string;
    display_name: string;
    description: string;
    is_default: boolean;
    reasoning_efforts: string[];
    routing: { tier: string; cost: string; when: string; alias: string } | null;
  }>;
  routing_stale: boolean;
}): string {
  const lines = [`Default model: ${result.default_model}`];
  if (result.routing_stale) {
    lines.push(
      "WARNING: the curated routing table references a model id that Codex no longer lists.",
    );
  }
  lines.push("", "Curated routing:");
  for (const model of result.models.filter((entry) => entry.routing)) {
    lines.push(
      `- ${model.display_name} (${model.id}, alias ${model.routing?.alias}) — ${model.routing?.tier}/${model.routing?.cost}: ${model.routing?.when}`,
    );
  }
  lines.push("", "All visible models:");
  for (const model of result.models) {
    lines.push(
      `- ${model.id} — ${model.description} (efforts: ${model.reasoning_efforts.join(", ") || "n/a"})`,
    );
  }
  return lines.join("\n");
}

export function renderError(error: { code: string; message: string; hint?: string }): string {
  return [`Error [${error.code}]: ${error.message}`, error.hint ? `Hint: ${error.hint}` : ""]
    .filter(Boolean)
    .join("\n");
}
