# Getting started

## Prerequisites

- **Node.js ≥ 20.19**.
- **Codex CLI 0.172.x** on `PATH` and logged in:

  ```bash
  codex --version
  codex login
  ```

  `codex-the-nerd` drives `codex app-server` over stdio; it uses your existing Codex authentication and `CODEX_HOME`.
- A **git worktree** for the project you delegate in (recommended; Codex may refuse writes outside git).
- Network access the first time `npx` fetches the published server.

## Verify the environment

```bash
npx -y codex-the-nerd@0.1.0 doctor
```

The doctor checks Node, the Codex binary and version, the state directory, the app-server handshake (`initialize` + `model/list`), the curated Astra/Sol/Terra model ids, and the resolved workspace. Use `--json` for scripts.

## Claude Code

Install the marketplace and plugin:

```bash
claude plugin marketplace add ExplodingKonjac/codex-the-nerd
claude plugin install codex-nerd@codex-the-nerd
```

Inside a session, `/plugin` shows the plugin and its MCP server; `/mcp` shows `plugin:codex-nerd:codex`. The five skills appear as `/codex-nerd:delegate-*`.

For local development without installing:

```bash
claude --plugin-dir ./plugins/codex-nerd
```

Claude Code exposes the tools as `mcp__plugin_codex-nerd_codex__<tool>`. The plugin sets a 15-minute per-call timeout and the server emits progress every five seconds, so long `wait_for_turn` calls do not hit the stdio idle timeout.

## Antigravity

Install the fused plugin directory:

```bash
agy plugin install ./plugins/codex-nerd
# or from GitHub:
git clone https://github.com/ExplodingKonjac/codex-the-nerd
agy plugin install ./codex-the-nerd/plugins/codex-nerd
```

The plugin ships both `mcp.json` (portable Agent Plugins) and `mcp_config.json` (Antigravity native), so it works with or without `enable-agent-plugins-spec`. It also ships five skills and a `model_decision` rule.

Validate before/after editing:

```bash
agy plugin validate plugins/codex-nerd --strict
```

Antigravity defaults MCP tools to **Ask** permission and lazily discovers them. Allow `mcp(codex/*)` in your policy if you want the nerd workflow to run without per-call prompts. The native MCP config sets `timeoutSeconds: 900`.

## OpenCode 2.x

```bash
opencode plugin add codex-the-nerd-opencode@0.1.0
```

The plugin registers the MCP server (unless a server named `codex` already exists) and adds a `/nerd` command. It is V2-only; OpenCode 1.x uses an incompatible plugin API.

Manual configuration:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "codex": {
        "type": "local",
        "command": ["npx", "-y", "codex-the-nerd@0.1.0", "mcp"],
        "cwd": ".",
        "environment": { "CODEX_NERD_LOG": "warn" },
        "timeout": { "execution": 900000 }
      }
    }
  }
}
```

OpenCode names tools `<server>_<tool>`, so they appear as `codex_start_session`, `codex_send_task`, etc.

## First delegation

Ask your host agent to use the implementation skill, or call the tools directly:

```text
Use codex_start_session with model "sol".
Then codex_send_task:
  Goal: Add a `slugify(input: string): string` helper to src/strings.ts and a node:test suite.
  Acceptance criteria:
    1. slugify lowercases, trims, and replaces non-alphanumerics with single hyphens.
    2. node --test passes.
    3. The report includes the command and exit code.
  Constraints: no new dependencies; do not touch src/old.ts.
Then codex_wait_for_turn and report the RESULT/CHANGES/EVIDENCE.
```

After the turn completes, read `get_changes` and re-run `node --test` yourself. If the report claims something you cannot reproduce, send a follow-up with the discrepancy rather than accepting it.

## Local development of the server

Plugin manifests pin `npx codex-the-nerd@<version>`, so they use the published package. To test local changes end-to-end:

```bash
pnpm build
# point an MCP client at the local bundle:
node packages/mcp-server/dist/index.js mcp
```

Or publish a dev version and update the pins with `node scripts/sync-version.mjs <version>`.
