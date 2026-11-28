# codex-nerd plugin

Delegate hard, bounded, checkable work to a Codex nerd.

## What it provides

- A stdio MCP server (`codex-the-nerd`) that manages Codex sessions in your workspace:
  `start_session`, `send_task`, `wait_for_turn`, `get_session`, `list_sessions`,
  `interrupt_turn`, `fork_session`, `get_transcript`, `get_changes`,
  `review_changes`, `list_models`, `close_session`.
- Five delegation skills: implementation, code review, debugging, verification, algorithms.
- An Antigravity delegation rule.
- Astra/Sol/Terra model routing exposed in the tool descriptions.

## Install

**Claude Code** (from the repository root as a marketplace):

```bash
claude plugin marketplace add <owner>/codex-the-nerd
claude plugin install codex-nerd@codex-the-nerd
```

Or load the plugin directly for development:

```bash
claude --plugin-dir ./plugins/codex-nerd
```

**Antigravity**:

```bash
agy plugin install ./plugins/codex-nerd
# or clone the repository first:
git clone https://github.com/<owner>/codex-the-nerd
agy plugin install ./codex-the-nerd/plugins/codex-nerd
agy plugin validate plugins/codex-nerd --strict
```

The plugin ships both `mcp.json` (portable Agent Plugins) and `mcp_config.json`
(Antigravity native), so it also works when the Agent Plugins flag is off.

**OpenCode 2.x** uses the separate npm plugin:

```bash
opencode plugin add codex-the-nerd-opencode@0.1.0
```

## Requirements

- Node.js >= 20.19
- Codex CLI 0.172.x installed and logged in (`codex login`)
- A git worktree (recommended; set `CODEX_NERD_REQUIRE_GIT=0` to allow non-git)
- Network access on first run if `npx` needs to fetch the published server

## Safety

Default sessions use `sandbox: workspace-write` with Codex `auto_review` for
escalation requests. Interactive approvals are declined and surfaced as
warnings. `danger-full-access` requires `CODEX_NERD_ALLOW_DANGER=1`.

Run `npx -y codex-the-nerd@0.1.0 doctor` to check the environment.
