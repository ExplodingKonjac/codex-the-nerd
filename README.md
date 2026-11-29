# codex-the-nerd

**Codex is a brilliant nerd and a bad CEO.**

GPT-class models are exceptional at hard, standardized, strongly-rewarded tasks — implementing a precise plan, fixing a reproducible bug, reviewing a diff, writing tests, solving a constrained algorithm, verifying a migration. They are poor at setting goals, making global trade-offs, and deciding what "good" means.

`codex-the-nerd` wraps Codex as a **disciplined subagent MCP service**. The calling agent keeps ownership of goals and judgment; the server provides session management, workspace containment, model routing, and a clean assignment channel.

## What the nerd is for

- Implementing a plan that is already specific.
- Debugging a failure with a reproducible command.
- Reviewing a diff for concrete, file-level findings.
- Writing or strengthening tests.
- Solving a constrained algorithm with validation.
- Independently verifying a claim, fix, or migration.

## What it is not for

- Deciding what to build, product direction, or design taste.
- Open-ended research where "done" is undefined.
- Irreversible operations whose policy is undecided.
- A replacement for the caller's own judgment or verification.

## Model routing

The tool descriptions teach the agent to pick deliberately:

| Model | Cost | Use for |
| --- | --- | --- |
| **GPT 6.2 Astra** (`gpt-6.2-astra`, alias `astra`) | Highest | Hardest work: subtle algorithms, concurrency, deep refactors, security-sensitive reviews. Escalate only when Sol fails or the task is clearly above general implementation. |
| **GPT 6.2 Sol** (`gpt-6.2-sol`, alias `sol`) | Most economic, default | Most general work: implementation from a precise plan, code review, debugging, tests, verification. |
| **GPT 6.1 Terra** (`gpt-6.1-terra`, alias `terra`) | Cheapest | Dummy work: boilerplate, renames, formatting, simple scaffolding. |

`list_models` returns the live Codex catalog and marks these curated tiers; it reports `routing_stale` if a curated id disappears.

## Install

Requirements: Node.js ≥ 20.19, Codex CLI 0.172.x installed and logged in (`codex login`), and a git worktree (recommended).

The plugin ships a self-contained server bundle (`plugins/codex-nerd/server/index.js`). Nothing is fetched from npm at install or run time.

### Claude Code

```bash
claude plugin marketplace add ExplodingKonjac/codex-the-nerd
claude plugin install codex-nerd@codex-the-nerd
```

### Antigravity

```bash
agy plugin install https://github.com/ExplodingKonjac/codex-the-nerd
```

Or from a checkout:

```bash
agy plugin install ./plugins/codex-nerd
agy plugin validate plugins/codex-nerd --strict
```

### OpenCode 2.x

Add the MCP server manually, pointing at the bundled entry point with an absolute path:

```jsonc
{
  "mcp": {
    "servers": {
      "codex": {
        "type": "local",
        "command": [
          "node",
          "/absolute/path/to/codex-the-nerd/plugins/codex-nerd/server/index.js",
          "mcp"
        ],
        "timeout": { "execution": 900000 }
      }
    }
  }
}
```

OpenCode exposes the tools as `codex_start_session`, `codex_send_task`, etc.

Check the environment at any time from a checkout:

```bash
node plugins/codex-nerd/server/index.js doctor
```

## The delegation loop

1. **`start_session`** — create a Codex thread in the workspace. Choose a model, sandbox, and approval policy.
2. **`send_task`** — send the goal plus checkable acceptance criteria and constraints. They are passed through as the assignment prompt; it returns a turn id immediately.
3. **`wait_for_turn`** — block until the turn ends (60s default, 300s max). On timeout it returns `running`; call it again. Progress notifications keep host idle timeouts alive.
4. **Verify** — inspect the final report and `get_changes`, then re-run the claimed verification yourself.
5. **Manage** — `interrupt_turn` for a wrong direction, `fork_session` for a parallel alternative, `close_session` when finished.

Every turn is persisted by Codex. A session id is the Codex thread id, so sessions survive MCP restarts and can be resumed.

## MCP surface

| Tool | Purpose |
| --- | --- |
| `start_session` | Create a Codex thread bound to workspace, model, sandbox, and approvals |
| `send_task` | Send a self-contained assignment (never blocks) |
| `wait_for_turn` | Wait for the terminal report, evidence, and changed files |
| `get_session` | Status, usage, pending approval, last report |
| `list_sessions` | Find an existing Codex session to resume |
| `interrupt_turn` | Stop the active turn |
| `fork_session` | Branch a parallel alternative |
| `get_transcript` | Paged transcript of messages, commands, and changes |
| `get_changes` | Changed files and unified diffs |
| `review_changes` | Codex's native review mode |
| `list_models` | Live model catalog + curated routing |
| `close_session` | Detach, archive, or delete |

Five prompts (`implement_task`, `review_code`, `debug_failure`, `verify_changes`, `solve_problem`) and five host-native skills ship in the plugin.

## Safety

- Default sandbox is `workspace-write`.
- Default approvals are Codex `on-request` routed to `auto_review`; escalation requests are risk-reviewed by Codex.
- There is no interactive approval bridge: any approval request that reaches the server is declined and surfaced in `get_session` / `wait_for_turn` warnings.
- `danger-full-access` requires `CODEX_NERD_ALLOW_DANGER=1`.
- A workspace must exist, be a directory, and not be `/`, the home directory itself, or a `.git` path; symlinks are resolved.
- The Codex sandbox confines writes to the session workspace.
- Deleting a session requires `confirm: true`.

See [docs/security.md](docs/security.md) for the full model.

## Architecture

```
Claude Code / Antigravity / OpenCode
        │ stdio MCP
        ▼
codex-the-nerd (Node/TypeScript)
  ├─ 12 tools + prompts + progress/cancel
  ├─ session manager + event journal + waiters
  ├─ CodexBackend ⇄ codex app-server (JSON-RPC)
  └─ model routing, workspace policy, doctor
        ▼
Codex (auto-review, workspace sandbox, model catalog)
```

The repository is also a **fusion plugin package**: `plugins/codex-nerd` is simultaneously a Claude Code plugin, an Antigravity plugin, and a portable Agent Plugins v1 package, sharing one set of skills. The same directory ships the single-file server bundle at `server/index.js`, so the plugin has no registry dependency. See [docs/architecture.md](docs/architecture.md).

## Development

```bash
pnpm install
pnpm gen:protocol     # regenerate app-server types from the installed Codex
pnpm build            # builds packages and regenerates the plugin bundle
pnpm typecheck
pnpm lint
pnpm test
pnpm check:plugins
pnpm check:versions
```

`pnpm build` writes `plugins/codex-nerd/server/index.js`; commit the result with your changes. CI fails when the committed bundle differs from a fresh build.

The protocol types are vendored from `codex-cli 0.172.0`. The app-server is experimental; see [docs/compatibility.md](docs/compatibility.md).

## Limitations

- stdio transport only in v1; no remote HTTP server or multi-user auth.
- Codex app-server protocol may drift; pin/verify the Codex version.
- No interactive approval bridge; use auto-review or `approvals: "never"`.
- OpenCode requires a manual MCP entry; no OpenCode plugin adapter is shipped.
- Node.js must be installed; there is no standalone binary.

## License

Apache-2.0. See [LICENSE](LICENSE).
