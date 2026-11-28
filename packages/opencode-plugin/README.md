# codex-the-nerd-opencode

OpenCode 2.x plugin that installs the [codex-the-nerd](https://github.com/ExplodingKonjac/codex-the-nerd)
MCP server and adds a `/nerd` delegation command.

```bash
opencode plugin add codex-the-nerd-opencode@0.1.0
```

The plugin:

- registers the `codex` MCP server (`npx codex-the-nerd@<version> mcp`) for the
  current project, unless a server named `codex` already exists;
- sets a 15-minute tool execution timeout;
- adds `/nerd`, which injects the delegation brief and Astra/Sol/Terra model
  guidance into the current session.

Requires OpenCode ≥ 2.3.0 (`@opencode/plugin` 2.x). OpenCode 1.x is not
supported; the MCP server can still be configured manually there.

Tools appear as `codex_start_session`, `codex_send_task`, `codex_wait_for_turn`,
etc.

## License

Apache-2.0.
