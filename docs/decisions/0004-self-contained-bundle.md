# ADR 0004: Ship the server inside the plugin, not through npm

- **Status:** accepted
- **Date:** 2026-11-28

## Context

The first distribution pinned `npx -y codex-the-nerd@<version> mcp` in every
plugin manifest. That made the plugin unusable until both npm packages were
published, tied installs to registry availability, and added a first-run
download. Publishing also required an npm account, an `NPM_TOKEN` secret, and a
separate OpenCode adapter package that existed only to register the same MCP
server.

Claude Code (`.mcp.json`), Antigravity (`mcp_config.json`), and Agent Plugins
(`mcp.json`) all expand a plugin-root variable in MCP configuration, and both
Claude Code and Antigravity document it for exactly this use. A single bundled
file can therefore be referenced without an install step.

## Decision

Ship a committed, single-file bundle of the MCP server inside the plugin:

- `pnpm build:plugin` (`scripts/build-plugin.mjs`, tsup) bundles
  `packages/mcp-server` with core, `@modelcontextprotocol/sdk`, and `zod`
  inlined into `plugins/codex-nerd/server/index.js`.
- MCP manifests run `node ${PLUGIN_ROOT}/server/index.js mcp` (Claude Code uses
  `${CLAUDE_PLUGIN_ROOT}`; Agent Plugins and Antigravity use `${PLUGIN_ROOT}`).
- The bundle is committed. CI rebuilds it, fails if it differs from the
  committed copy, and smoke-tests `--version` before validating the plugin.
- The npm packages are no longer published. `packages/mcp-server` is private and
  remains the source for the bundle and for local CLI use.
- The OpenCode adapter package is removed. OpenCode is configured manually with
  an absolute path to the same bundle.
- The release workflow creates a GitHub Release with a zip of the plugin; no
  npm credentials are involved.

## Consequences

**Positive:** installation from Git, a marketplace, or a release zip needs no
registry and no build step; the shipped code is exactly the tested code; one
artifact serves all three hosts; publishing and secret management disappear.

**Negative:** the repository carries a generated ~850 KiB bundle, so source
changes require a rebuild and review noise increases (mitigated by marking it
`linguist-generated` and by the CI freshness check). Users still need Node.js;
dependency licenses must ship with the bundle.

**Neutral:** the plugin version now moves together with the bundle content.
`pnpm check:versions` runs the bundle and compares its reported version, so a
forgotten rebuild is caught before release.
