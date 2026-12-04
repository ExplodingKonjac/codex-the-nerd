# Compatibility

Verified on 2026-11-28 against locally installed tools.

| Component | Tested | Notes |
| --- | --- | --- |
| Node.js | 22.13+ (CI 22/24) | Uses built-in SQLite |
| Codex CLI | 0.172.0 | app-server protocol is experimental; types are vendored |
| Claude Code | 2.1.283 | plugin manifest, marketplace, MCP, skills |
| Antigravity CLI | 1.5.18 | fused plugin + native MCP config, strict validation |
| OpenCode | 2.3.0 | manual MCP entry pointing at `server/index.js` |
| MCP TypeScript SDK | 1.32.2 | negotiates classic revisions (≤2025-11-25) |
| Agent Plugins | 1.0.0 | `plugin.json` + `mcp.json` + `skills/` |

## Codex version policy

`codex-the-nerd` requires a Codex that supports the methods it uses:
`thread/start|resume|read|name/set|list|turns/list|items/list`,
`turn/start|steer|interrupt`, `model/list`, `account/read`.

- **Tested:** `0.172.x`. `doctor` reports it as `(tested)`.
- **Other versions:** allowed, with a warning. `initialize` and `model/list`
  must succeed; missing methods map to `codex_unsupported` with an upgrade hint.
- **Protocol drift:** `pnpm gen:protocol` regenerates the vendored types from the
  installed Codex. Review the diff before merging. A Codex-enabled CI job can
  run the same command and compare.

If `thread/start` rejects `approvalsReviewer: "auto_review"`, the server retries
once with `approvals: "never"` and returns a warning.

## Host specifics

### Claude Code

- Plugin MCP tools are named `mcp__plugin_codex-the-nerd_codex__<tool>`.
- Tool search is on by default; the server's instructions and tool descriptions
  are discoverable by search.
- Use `wait_subagent` or `wait_subagents` to check task status and retrieve final reports.
- The plugin `.mcp.json` sets a 15-minute per-tool-call timeout.
- claude.ai/Cowork do not run local stdio plugin servers; this is a local
  Claude Code plugin.

### Antigravity

- Ships both `mcp.json` (Agent Plugins, used when `enable-agent-plugins-spec` is
  on) and `mcp_config.json` (native fallback).
- `timeoutSeconds: 900` overrides the 180 s default per-call timeout. The same
  value also bounds connection/listing time.
- MCP tools may be lazily discovered; allow `mcp(codex/*)` if per-call Ask
  prompts interrupt the workflow.
- `agy plugin validate .` passes (with only the expected `AGENTS.md` note/warning when validating from the repository root).

### OpenCode

- Configured manually: add a local MCP server whose command is
  `["node", "<checkout>/server/index.js", "mcp"]`.
- Tools are named `<server>_<tool>` → `codex_spawn_subagent`, etc.
- Code Mode is the default; tools are grouped under `codex`.
- Set `timeout.execution` to 15 minutes to match the other hosts.

## MCP protocol

The server uses MCP SDK v1, which negotiates classic revisions up to
2025-11-25. It does not require the 2026-07-28 revision. This maximizes
compatibility with hosts that still use the classic `initialize` handshake.
The tasks extension is not implemented; async behavior is modeled explicitly by
`spawn_subagent` + `wait_subagent` or `wait_subagents`.

## Versioning

- `0.x` while the Codex app-server integration stabilizes.
- The plugin version, bundle version, and package versions are kept identical
  by `scripts/sync-version.mjs`; it runs the bundle and compares its reported
  version.
- CI rebuilds the bundle and fails if the committed copy is stale, then runs
  `claude plugin validate`, `agy plugin validate`, JSON/skill checks, and a
  bundle smoke test. Install the CLIs locally to run the full
  `pnpm check:plugins`.

## Minimum versions

- Node `>=22.13.0`
- Claude Code `>=2.1.28x` (plugin MCP support; tool search is optional)
- Antigravity `>=1.5`
- OpenCode `>=2.3.0` (manual MCP configuration)
- Codex CLI `0.172.x` tested; newer versions allowed with warnings
