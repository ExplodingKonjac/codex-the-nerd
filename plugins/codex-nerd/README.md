# codex-nerd plugin

Offload execution heavy lifting — search, research, coding, debugging, review, and verification — to Codex subagents while keeping direction, quality, and taste in the main agent.

## What it provides

- A bundled stdio server with `spawn_subagent`, `send_input`, `wait_subagent`,
  `wait_subagents`, `get_subagent_history`, `interrupt_subagent`, and `list_subagents`.
- The unified `use-codex-the-nerd` skill covering search, research, implementation, debugging, code review, verification, and algorithms.
- An Antigravity `model_decision` delegation rule.
- Astra/Sol/Terra routing in the server instructions.

The server is bundled into the plugin, so installation does not fetch anything
from npm.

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
agy plugin install https://github.com/<owner>/codex-the-nerd
```

Or from a local checkout:

```bash
agy plugin install ./plugins/codex-nerd
agy plugin validate plugins/codex-nerd --strict
```

The plugin ships both `mcp.json` (portable Agent Plugins) and `mcp_config.json`
(Antigravity native), so it also works when the Agent Plugins flag is off.

**OpenCode 2.x** uses a manual MCP entry:

```jsonc
{
  "mcp": {
    "servers": {
      "codex": {
        "type": "local",
        "command": ["node", "<checkout>/plugins/codex-nerd/server/index.js", "mcp"],
        "timeout": { "execution": 900000 }
      }
    }
  }
}
```

## Requirements

- Node.js >= 22.13
- Codex CLI 0.172.x installed and logged in (`codex login`)
- A git worktree (recommended; set `CODEX_NERD_REQUIRE_GIT=0` to allow non-git)

## Safety

Default tasks use `workspace-write` with Codex `auto_review`. Use
`access: "read-only"` for search, research, review, and verification.

Run the bundled doctor from a checkout:

```bash
node plugins/codex-nerd/server/index.js doctor
```
