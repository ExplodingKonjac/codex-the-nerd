# AGENTS.md

Guidance for contributors and coding agents working in this repository.

## What this repo is

`codex-the-nerd` wraps Codex as a disciplined subagent MCP service. The core
value is **integration discipline**: bounded tasks, checkable acceptance
criteria, deliberate model routing, and verifiable results.

## Layout

- `packages/core` — app-server client, session manager, workspace policy,
  prompts, model routing. Private workspace package.
- `packages/mcp-server` — the `codex-the-nerd` CLI/MCP server source. Private;
  it is bundled into the plugin rather than published.
- Root plugin files (`.claude-plugin/`, `plugin.json`, `mcp.json`,
  `mcp_config.json`, `.mcp.json`, `skills/`, `rules/`, `assets/`, `server/`) —
  fused Claude/Antigravity/Agent-Plugins artifact and marketplace at the repo
  root, with `plugins/codex-nerd` symlinked to `..`.
- `docs/` — architecture, tools, sessions, models, security, compatibility,
  troubleshooting, ADRs.
- `scripts/` — version sync, plugin checks, model checks, E2E.

## Commands

```bash
pnpm install
pnpm gen:protocol     # only when upgrading the Codex version
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm check:plugins
pnpm check:versions
pnpm check:models     # requires Codex auth
CODEX_NERD_E2E=1 pnpm e2e
```

## Invariants

1. **stdout is protocol.** The MCP server must never write non-JSON-RPC bytes to
   stdout. Logs go to stderr via `Logger`.
2. **The MCP API uses durable subagent IDs.** SQLite maps them to Codex homes,
   thread IDs, and workspaces. Codex owns task history. Reattach with `thread/resume`;
   keep backend IDs outside the public tool contract.
3. **Model routing text is user-facing.** Astra/Sol/Terra descriptions in tool
   descriptions, server instructions, skills, and docs must stay consistent with
   `packages/core/src/model-routing.ts`. Tests assert the table.
4. **One spawned app-server per MCP process.** Multiplex sessions; do not spawn
   per turn.
5. **No interactive approval bridge in v1.** Decline/record unexpected approval
   requests; rely on `auto_review` or `approvals: "never"`.
6. **Plugin fusion.** The root plugin must remain valid for Claude Code,
   Antigravity native, and Agent Plugins v1 (with `plugins/codex-nerd -> ..`).
   Keep `.mcp.json`, `mcp.json`, and `mcp_config.json` in sync;
   `pnpm check:plugins` enforces their paths and versions.
7. **Self-contained distribution.** The plugin runs
   `${PLUGIN_ROOT}/server/index.js`; never reintroduce an `npx` or npm-package
   dependency. `pnpm build` regenerates the committed bundle, and CI fails when
   the committed copy is stale. OpenCode is configured manually.
8. **Codex app-server is experimental.** Vendor generated types; do not
   hand-write wire types; document version assumptions.

## Testing expectations

- Unit tests for behavior changes in core; fake the app-server, never call Codex.
- Tool schema/description snapshots for the MCP surface.
- Plugin JSON and version consistency checks.
- Real-Codex E2E is opt-in (`CODEX_NERD_E2E=1`), never required in CI.

## Commits

Use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`,
`refactor:`). Commit at each coherent milestone, not one giant drop.
