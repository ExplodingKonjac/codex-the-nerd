# ADR 0002: One fused plugin body, host-specific adapters

- **Status:** accepted
- **Date:** 2026-11-28

## Context

The project must support Claude Code, Antigravity, and OpenCode. Their plugin
formats differ:

- Claude Code: `.claude-plugin/marketplace.json` (catalog) +
  `.claude-plugin/plugin.json` + `.mcp.json` + `skills/`.
- Antigravity: root `plugin.json` + `mcp_config.json` + `skills/` + `rules/`,
  with native and Agent Plugins loading modes.
- Agent Plugins (portable clients, including Antigravity with the flag on):
  root `plugin.json` (`$schema: https://agent-plugins.org/...`) + `mcp.json` +
  `skills/`.
- OpenCode: a manual MCP entry pointing at the same server bundle.

Duplicating skills and MCP configuration per host would drift. The repo also
needs to be a marketplace, not just a plugin.

## Decision

Use one plugin directory, `plugins/codex-nerd`, as the fused body:

- Claude Code reads `.claude-plugin/plugin.json`, `.mcp.json`, and the shared
  `skills/`.
- Antigravity reads root `plugin.json` (Agent Plugins v1 `$schema`), `skills/`,
  `rules/`, and either `mcp.json` (flag on) or `mcp_config.json` (native
  fallback).
- The repo root is the Claude marketplace.
- OpenCode is configured manually with an absolute path to the bundled server;
  it gets no adapter package.

The root `plugin.json` includes `version` and `logo` as extra fields:
Agent Plugins clients ignore unknown fields, while Antigravity's native loader
uses them for listing. Both MCP files are shipped and validated with
`agy plugin validate --strict`.

## Consequences

**Positive:** one set of skills and one MCP server; Antigravity works with or
without the Agent Plugins flag; adding another Agent Plugins client costs almost
nothing; validation catches drift.

**Negative:** the directory contains files each host ignores; the Agent Plugins
flag changes which MCP file Antigravity uses; the manifest cannot express
Antigravity-specific metadata beyond the tolerated extras.

**Mitigations:** `scripts/check-plugins.mjs` validates both CLIs and asserts
version/path consistency; `docs/compatibility.md` records the tested `agy`
behavior; the plugin README explains the two MCP files.

**Update:** the npm adapter and pinned `npx` distribution were replaced by a
committed single-file bundle; see [ADR 0004](0004-self-contained-bundle.md).
