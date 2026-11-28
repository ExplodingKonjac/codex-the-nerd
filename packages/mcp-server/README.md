# codex-the-nerd (source package)

Codex as a disciplined subagent MCP service: hard, bounded, checkable work with
deliberate model routing.

This package is private. The shipped artifact is the single-file bundle at
`plugins/codex-nerd/server/index.js`; this package is the source for it and for
local CLI use.

```bash
pnpm build:plugin
node plugins/codex-nerd/server/index.js doctor
node plugins/codex-nerd/server/index.js mcp   # stdio MCP server
```

## What it provides

Twelve MCP tools for Codex sessions: `start_session`, `send_task`,
`wait_for_turn`, `get_session`, `list_sessions`, `interrupt_turn`,
`fork_session`, `get_transcript`, `get_changes`, `review_changes`,
`list_models`, `close_session`.

Model routing is part of the tool descriptions:

- **GPT 6.2 Astra** (`gpt-6.2-astra`, `astra`) — hardest work, most expensive.
- **GPT 6.2 Sol** (`gpt-6.2-sol`, `sol`) — general work, default.
- **GPT 6.1 Terra** (`gpt-6.1-terra`, `terra`) — dummy/mechanical work, cheapest.

## Requirements

- Node.js ≥ 20.19
- Codex CLI 0.172.x installed and logged in
- A git worktree (recommended)

Default sessions use `sandbox: workspace-write` with Codex `auto_review`.
`danger-full-access` requires `CODEX_NERD_ALLOW_DANGER=1`.

See the repository README for host installs, security, and architecture:
<https://github.com/ExplodingKonjac/codex-the-nerd>.

## License

Apache-2.0.
