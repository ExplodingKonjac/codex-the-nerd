# Security

## Threat model

`codex-the-nerd` is a local stdio MCP server. Its trust boundaries are:

1. **The calling agent** can ask for arbitrary Codex sessions in allowed
   workspaces. It is not trusted to respect the user's intent; the host's own
   permission model governs whether the tools are callable.
2. **Codex** executes commands and edits files under its sandbox and approval
   policy. Codex, not this server, is the execution sandbox.
3. **The workspace** is the unit of access. An allowed workspace means the nerd
   may read and write there (subject to Codex's sandbox).
4. **Plugin contents** (skills/rules/MCP config) are data the host loads. Review
   plugin changes like code.

The server does not expose a network listener in v1 and does not accept remote
connections.

## Workspace validation

Resolution order: explicit `workspace` → `CODEX_NERD_WORKSPACE` → MCP
`roots/list` → `CLAUDE_PROJECT_DIR` → process cwd.

Before a session starts:

- the path must exist and be a directory;
- symlinks are resolved;
- `/`, the home directory itself, and `.git` paths are rejected;
- a git worktree is required by default; `CODEX_NERD_REQUIRE_GIT=0` relaxes this
  with a warning.

There is no allowlist of roots: an explicit `workspace` may point at any
directory the MCP server can read. The containment boundary is the Codex
sandbox, which defaults to `workspace-write` and confines writes to the session
workspace. If a caller must be prevented from choosing a directory, run the MCP
server in a container or under an account that cannot read that directory.

## Execution policy

| Layer | Default | Override |
| --- | --- | --- |
| Sandbox | `workspace-write` | `access: "read-only"` |
| Approval policy | `on-request` | fallback to `never` |
| Approval reviewer | `auto_review` | fallback to `never` with a warning |
| Interrupt on overrun | off | `CODEX_NERD_MAX_TURN_MINUTES` |

`auto_review` asks Codex's risk-based reviewer to decide on sandbox escapes,
blocked network access, MCP approval prompts, and similar escalations. This
server does **not** implement an interactive approval bridge:

- Command/file-change approval requests that still reach the server are
  declined.
- Permission/elicitation requests are answered with an error and recorded.
- The server logs the declined request.

If a task needs interactive approvals, it is not a good nerd task; make the
policy explicit, narrow the scope, or run it interactively in Codex.

## Secrets and logging

- The server never asks for or stores Codex credentials; it inherits
  `CODEX_HOME` and the user's existing login.
- Logs go to stderr only; stdout is exclusively MCP protocol.
- Default log level is `warn`; prompts and transcripts are not logged unless
  `CODEX_NERD_LOG=debug` (and even then, only metadata by default).
- Logger context keys matching token/secret/password/api-key/authorization/cookie
  are redacted.
- Backend IDs may appear in local logs. SQLite keeps the latest final report
  for each subagent, so keep the state directory private.
  The database contains conversation mappings and workspace paths.

## Prompt injection and untrusted content

The subagent reads repository files and command output. Treat its report as
untrusted claims, especially when it summarizes a file or a web page, and verify
before acting on it. Never let a subagent's report authorize a destructive
action on its own.

## Supply chain

- The plugin ships a committed, single-file server bundle
  (`server/index.js`); installs do not fetch code from npm.
- The bundle is generated from this repository. Review changes to `server/` as
  code; `server/THIRD_PARTY_NOTICES.md` lists the inlined
  dependencies (MCP SDK, zod).
- CI rebuilds the bundle and fails if the committed copy does not match source,
  so a release cannot silently ship a different binary.
- The Claude marketplace copies the plugin body at install time. Review the
  diff before updating.
- Antigravity plugins can bundle skills, rules, agents, hooks, and MCP servers.
  This plugin ships skills, a rule, and the MCP config; review the files before
  enabling.
- Codex itself is a separate supply chain: keep it updated and review its
  sandbox/approval configuration.

## Destructive operations

- `interrupt_subagent` stops the in-flight task and preserves the conversation.
- `delete_subagent` permanently deletes a subagent's Codex conversation and local record; it requires `confirm: true` and refuses to delete tasks actively owned by another running MCP process.
- The server never runs a shell command itself; it only asks Codex to.
