# ADR 0005: Drop the allowed-roots allowlist

- **Status:** accepted
- **Date:** 2026-11-29

## Context

`start_session` accepted a `workspace` argument and checked the resolved path
against an allowlist: MCP `roots/list`, `CLAUDE_PROJECT_DIR`, the process cwd,
plus anything in `CODEX_NERD_ALLOWED_ROOTS`. The intent was defense in depth
against a prompt-injected caller pointing Codex at an arbitrary directory.

In practice the allowlist produced more confusion than protection:

- Every host resolves roots differently. Claude Code answers `roots/list`;
  Antigravity and manually configured OpenCode may not. Users hit
  `workspace_not_allowed` for perfectly ordinary directories and had to learn an
  extra environment variable to proceed.
- The check constrained only *which directory a session opens in*, not what
  Codex may write. Real containment is Codex's own sandbox
  (`workspace-write` by default), which confines writes to the session
  workspace regardless of where that workspace lives.
- The failure was not a security boundary against a hostile local user: anyone
  who can set the MCP server's environment can already start Codex directly.

## Decision

Remove the allowlist and the `CODEX_NERD_ALLOWED_ROOTS` variable.

`resolveWorkspace` still:

- requires the path to exist and be a directory;
- resolves symlinks;
- rejects `/`, the home directory itself, and `.git` paths;
- requires a git worktree by default (`CODEX_NERD_REQUIRE_GIT=0` relaxes this).

An explicit `workspace` may now point at any directory the MCP server can read.
Root discovery keeps its previous precedence for the default workspace:
`CODEX_NERD_WORKSPACE` → MCP `roots/list` → `CLAUDE_PROJECT_DIR` → process cwd.

## Consequences

**Positive:** one fewer environment variable and one fewer failure mode; the
documented resolution order now matches what the code does; setup instructions
for Antigravity and OpenCode no longer need host-specific root gymnastics.

**Negative:** a caller that is tricked into passing an unexpected absolute path
will open a session there. Mitigations: the Codex sandbox still bounds writes to
that directory, `danger-full-access` stays gated behind
`CODEX_NERD_ALLOW_DANGER=1`, and the calling agent is expected to verify what it
asked for. Users who want stricter isolation should run the MCP server in a
container or under a restricted OS account.

**Neutral:** `workspace_not_allowed` remains as an error code for the
root/home/`.git` rejections.