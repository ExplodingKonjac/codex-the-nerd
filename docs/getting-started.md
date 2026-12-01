# Getting started

## Prerequisites

- **Node.js ≥ 22.13**.
- **Codex CLI 0.172.x** on `PATH` and logged in:

  ```bash
  codex --version
  codex login
  ```

  `codex-the-nerd` drives `codex app-server` over stdio; it uses your existing Codex authentication and `CODEX_HOME`.
- A **git worktree** for the project you delegate in (recommended; Codex may refuse writes outside git).

The plugin ships its own server bundle, so there is no package to install from npm and no first-run download.

## Verify the environment

From a repository checkout:

```bash
node plugins/codex-nerd/server/index.js doctor
```

The doctor checks Node, the Codex binary and version, the state directory, the app-server handshake (`initialize` + `model/list`), the curated Astra/Sol/Terra model ids, and the resolved workspace. Use `--json` for scripts.

## Claude Code

Install the marketplace and plugin:

```bash
claude plugin marketplace add ExplodingKonjac/codex-the-nerd
claude plugin install codex-nerd@codex-the-nerd
```

Inside a session, `/plugin` shows the plugin and its MCP server; `/mcp` shows `plugin:codex-nerd:codex`. The unified skill appears as `/codex-nerd:use-codex-the-nerd`.

For local development without installing:

```bash
claude --plugin-dir ./plugins/codex-nerd
```

Claude Code exposes the tools as `mcp__plugin_codex-nerd_codex__<tool>`.

## Antigravity

Install the plugin directly from GitHub or from a local checkout:

```bash
agy plugin install https://github.com/ExplodingKonjac/codex-the-nerd
# or from a local checkout:
agy plugin install ./plugins/codex-nerd
agy plugin validate plugins/codex-nerd --strict
```

The plugin ships both `mcp.json` (portable Agent Plugins) and `mcp_config.json` (Antigravity native), so it works with or without `enable-agent-plugins-spec`. It also ships the `use-codex-the-nerd` skill and a `model_decision` rule.

Validate before/after editing:

```bash
agy plugin validate plugins/codex-nerd --strict
```

Antigravity defaults MCP tools to **Ask** permission and lazily discovers them. Allow `mcp(codex/*)` in your policy if you want the nerd workflow to run without per-call prompts. The native MCP config sets `timeoutSeconds: 900`.

## OpenCode 2.x

OpenCode uses a manual MCP entry that points at the bundled server. Use an absolute path to your checkout (or to the installed plugin directory):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "codex": {
        "type": "local",
        "command": [
          "node",
          "/absolute/path/to/codex-the-nerd/plugins/codex-nerd/server/index.js",
          "mcp"
        ],
        "cwd": ".",
        "environment": { "CODEX_NERD_LOG": "warn" },
        "timeout": { "execution": 900000 }
      }
    }
  }
}
```

OpenCode names tools `<server>_<tool>`, so they appear as `codex_spawn_subagent`, `codex_wait_subagent`, etc.

## First delegation

Ask your host agent to use the `use-codex-the-nerd` skill, or call the tools directly:

```text
Use codex_spawn_subagent with model "sol" and this task:
  Goal: Add a `slugify(input: string): string` helper to src/strings.ts and a node:test suite.
  Acceptance criteria:
    1. slugify lowercases, trims, and replaces non-alphanumerics with single hyphens.
    2. node --test passes.
    3. The report includes the command and exit code.
  Constraints: no new dependencies; do not touch src/old.ts.
Then call codex_wait_subagent with the returned subagent_id and summarize the final report.
```

After the task completes, inspect the workspace diff and re-run `node --test`. Use `send_input` with the same ID to follow up on a discrepancy.

## Local development of the server

The plugin manifest points at `${PLUGIN_ROOT}/server/index.js`, so the bundle in `plugins/codex-nerd/` is what users actually run. Rebuild it before testing local changes:

```bash
pnpm build
node plugins/codex-nerd/server/index.js mcp
```

`pnpm build` builds the workspace packages and then regenerates the plugin bundle. Commit the rebuilt bundle; CI fails when it is stale.
