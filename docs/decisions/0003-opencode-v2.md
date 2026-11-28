# ADR 0003: OpenCode V2 only, with an auto-registering plugin

- **Status:** superseded by [ADR 0004](0004-self-contained-bundle.md); the
  OpenCode adapter package was removed in favor of a manual MCP entry.
- **Date:** 2026-11-28

## Context

OpenCode has two incompatible plugin surfaces. V1 (`opencode` 1.x) uses a
function export with `config`/`tool`/hook methods and `mcp.<name>` config. V2
(`opencode` 2.x, `@opencode/plugin`) uses `Plugin.define({ id, setup })` with a
domain context (`ctx.mcp`, `ctx.command`, `ctx.session`, …) and
`mcp.servers.<name>` config.

The installed/tested OpenCode is 2.3.0; the current documentation and
`@opencode/plugin` 2.4.x target V2. Supporting both would double the adapter and
test surface for a version line that is being replaced.

## Decision

Ship `codex-the-nerd-opencode` as a V2-only npm plugin:

- `ctx.mcp.transform` registers the `codex` MCP server with
  `npx codex-the-nerd@<version> mcp`, `cwd: ctx.location.directory`, and a
  15-minute execution timeout. It does not overwrite a user-defined `codex`
  server.
- `ctx.command.transform` adds `/nerd`, which injects the delegation brief and
  Astra/Sol/Terra guidance into the current session.
- The plugin declares `@opencode/plugin` as a peer dependency (`>=2.3.0 <3`) and
  documents the manual `mcp.servers` config as a fallback.

## Consequences

**Positive:** a one-line install, no manual config, and a small adapter that
matches the shipping API. The MCP server remains fully usable without the
plugin.

**Negative:** OpenCode 1.x users must upgrade or use the manual MCP config (the
server itself still works). A future V2 API change may require a plugin update;
the peer range and versioned release make that explicit.

**Neutral:** tool names are `codex_*`, because OpenCode prefixes MCP tools with
the server name; the server key is deliberately short.
