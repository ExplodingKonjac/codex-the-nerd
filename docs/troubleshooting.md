# Troubleshooting

Start with:

```bash
node plugins/codex-nerd/server/index.js doctor
```

`doctor --json` gives machine-readable checks for Node, Codex, the state
directory, the app-server handshake, the model catalog, and the workspace.

## `codex_not_installed` / `Codex binary not found`

- Install the Codex CLI and ensure `codex --version` works in the same shell that
  launches the MCP server.
- If Codex lives outside `PATH`, set `CODEX_NERD_CODEX_BIN=/absolute/path/to/codex`
  in the MCP server environment.
- Plugin manifests run `node`; make sure the process that launches the MCP server
  has `node` on its `PATH` and can see your shell's `PATH` for `codex`.

## `codex_not_authenticated` / app-server fails to initialize

- Run `codex login` and retry.
- The MCP server inherits `CODEX_HOME`; if you use a custom Codex home, set it
  in the MCP server environment too.
- Check that `CODEX_HOME` is writable by the user running the MCP server. The
  app-server initializes SQLite state and will fail on a read-only home.
- Run `codex --version` and `codex login status` (if available) outside the
  host agent.

## `workspace_not_allowed`

- The server refuses `/`, the home directory itself, and `.git` paths as
  workspaces; point the session at a project subdirectory.
- Symlinks are resolved before the check; point at the real project directory.

## `workspace_not_git`

- Use a git worktree, or set `CODEX_NERD_REQUIRE_GIT=0` to allow non-git
  directories. Codex may still refuse writes outside git depending on its
  configuration.

## `subagent_not_found` or `unavailable`

- `list_subagents` shows registered IDs in the workspace. Check `CODEX_HOME`
  and `CODEX_NERD_STATE_DIR` match the original host configuration.
- If the underlying conversation was deleted, its saved entry returns `unavailable`.
- To register conversations from an older release, see [migration](migration-0.4.md).

## `wait_subagent` keeps returning `running`

Use `get_subagent_history` with an explicit `limit` to inspect recent saved
activity. To stop a task, call `interrupt_subagent`, then wait for the
interrupted state before sending a follow-up.

Calls are capped at `CODEX_NERD_WAIT_MAX_SECONDS` (default 300). Hosts also have
their own timeouts:

- Claude Code: 15-minute per-call timeout from the plugin; auto-backgrounds long
  main-conversation calls after 2 minutes.
- Antigravity: `timeoutSeconds: 900` in the plugin MCP config.
- OpenCode: `timeout.execution: 900000` from the manual MCP config.

## `approval_blocked` or warnings about declined approvals

The server has no interactive approval bridge. It declines command/file-change
approval requests and errors on permission/elicitation requests, recording the
request for visibility.

- Prefer `access: "read-only"` for reviews and verification.
- Keep `access: "workspace-write"` for implementation.
- If auto-review is unavailable, the session falls back to `never` with a
  warning.

## Codex commands fail with a bubblewrap/namespace error

On Linux, Codex's `workspace-write` sandbox uses bubblewrap. If the kernel
disallows unprivileged user namespaces, shell commands fail with:

```text
bwrap: No permissions to create a new namespace
```

That is a Codex/host sandbox limitation, not an MCP server error. Options:

- enable unprivileged user namespaces for the user, or
- use a Codex environment that provides a working sandbox.

## `codex_unsupported`

The installed Codex does not implement an app-server method. Upgrade Codex, or
pin a supported 0.172.x build. `doctor` prints the detected version; the
compatibility matrix is in [compatibility.md](compatibility.md).

## Model missing

Check the live catalog in Codex or run `doctor` for the curated IDs. Pass a
supported exact ID to `spawn_subagent`. Update
`packages/core/src/model-routing.ts` and `pnpm check:models` when a model is
retired. Until then, Astra/Sol/Terra aliases resolve to the curated ids and may
fail if Codex rejects them.

## The plugin server fails to start

The plugin runs `node ${PLUGIN_ROOT}/server/index.js mcp`; there is no download
step. Check, in order:

- `node --version` is ≥ 22.13 on the `PATH` the host uses.
- `plugins/codex-nerd/server/index.js` exists in the installed plugin copy.
  Marketplace installs copy the plugin body, including `server/`.
- Run it manually to see the real error:

  ```bash
  node /path/to/plugins/codex-nerd/server/index.js doctor
  ```

- `CODEX_NERD_LOG=debug` in the MCP server environment makes startup failures
  visible in the host logs.

## Claude Code does not show the plugin

- Validate: `claude plugin validate plugins/codex-nerd`.
- Re-add the marketplace after edits, or use `--plugin-dir` for development.
- Check `/mcp` for `plugin:codex-nerd:codex`; check `/plugin` errors.
- Confirm the installed copy contains `server/index.js`; if it is missing, the
  plugin was installed before the bundle was added.

## Antigravity does not load the plugin

- Run `agy plugin validate plugins/codex-nerd --strict`.
- The plugin supports both the native format and Agent Plugins; if one path is
  disabled, the other should still provide MCP servers (`mcp_config.json` vs
  `mcp.json`).
- MCP tools may be lazily discovered; search for `codex` in the tool picker.
- Allow `mcp(codex/*)` if Ask permission prompts block the workflow.

## OpenCode does not load the MCP server

- OpenCode is configured manually; there is no plugin package to install.
- Add a local MCP entry with `command: ["node", "<absolute path>/server/index.js", "mcp"]`.
- Use an absolute path: OpenCode may resolve relative paths from a different
  working directory.
- Tool names are `codex_spawn_subagent`, etc.

## Logs

Set `CODEX_NERD_LOG=debug` (optionally `CODEX_NERD_LOG_FORMAT=json`) in the MCP
server environment. Logs go to stderr; never parse stdout, which is the MCP
protocol. Secrets are redacted by key name.
