# ADR 0001: Drive Codex through `app-server`, not `exec`

- **Status:** accepted
- **Date:** 2026-11-28

## Context

Codex can be embedded in three ways:

1. `codex exec --json` — one process per turn, resumable by session id, no
   interactive control.
2. `@openai/codex-sdk` — a TypeScript wrapper that spawns the CLI and exchanges
   JSONL events. The same process-per-turn model, with convenience APIs.
3. `codex app-server` — a long-lived JSON-RPC server with thread and turn
   lifecycle: start/resume/fork/archive, turn start/steer/interrupt, review,
   model catalog, token usage, and approval requests.

The service needs to create named sessions in a workspace, send follow-up
turns, wait without losing a completion, steer or interrupt a running turn, fork
alternatives, and list sessions. It also needs to respect Codex's auto-review
and sandbox policy.

## Decision

Use `codex app-server` over stdio, one child per MCP process, with the protocol
types vendored from the pinned Codex version.

- The app-server is explicitly experimental; we pin `codex-cli 0.172.0` as the
  tested version, vendor generated types, and fail with `codex_unsupported` when
  a method is missing.
- `exec`/SDK remain a possible fallback adapter but are not implemented: they
  cannot steer, interrupt in place, list threads, or carry approval requests.
- One child multiplexes all sessions; Codex persists threads, so the MCP server
  keeps no durable session registry.

## Consequences

**Positive:** real session control, resumable sessions, model catalog, usage,
native review, and a single auth/state path shared with Codex.

**Negative:** coupling to an experimental protocol. Mitigations: vendored types,
version probe, capability probe at startup (`model/list`), protocol drift CI,
and actionable errors. A future Codex release can break the integration; the
pinned test matrix and `doctor` make that visible quickly.

**Neutral:** the MCP server must run where Codex can write its state
(`CODEX_HOME`); this is normally outside the host agent's sandbox.
