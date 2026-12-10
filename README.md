# codex-the-nerd

**Codex is a brilliant nerd and a bad CEO.**

GPT-class models are exceptional at hard, standardized, strongly-rewarded tasks — implementing a precise plan, fixing a reproducible bug, reviewing a diff, writing tests, solving a constrained algorithm, verifying a migration. They are poor at setting goals, making global trade-offs, and deciding what "good" means.

`codex-the-nerd` wraps Codex as a **disciplined subagent MCP service**. The calling agent keeps ownership of goals and judgment; the server provides session management, workspace containment, model routing, and a clean assignment channel.

## What the nerd is for

- Codebase search, tracing call paths, reading large logs, and technical research.
- Implementing features, refactors, boilerplate, and migrations.
- Debugging a failure with a reproducible command.
- Reviewing a diff for concrete, `file:line` findings.
- Writing or strengthening tests.
- Solving a constrained algorithm with validation.
- Independently verifying a claim, fix, or migration.

## What it is not for

- Direction: deciding what to build, product goals, or architectural trade-offs.
- Quality & taste: replacing the main agent's own diff review, evidence verification, or aesthetic judgment.
- Irreversible operations whose policy is undecided.

## Model routing

The tool descriptions teach the agent to pick deliberately:

| Model | Cost | Use for |
| --- | --- | --- |
| **GPT 6.2 Astra** (`gpt-6.2-astra`, alias `astra`) | Highest | Hardest work: subtle algorithms, concurrency, deep refactors, security-sensitive reviews. Escalate only when Sol fails or the task is clearly above general implementation. |
| **GPT 6.2 Sol** (`gpt-6.2-sol`, alias `sol`) | Most economic, default | Most general work: codebase search and technical research, implementation from a precise plan, code review, debugging, tests, verification. |
| **GPT 6.1 Terra** (`gpt-6.1-terra`, alias `terra`) | Cheapest | Dummy work: simple lookups, boilerplate, renames, formatting, simple scaffolding. |

`doctor` checks the Codex catalog and warns if a curated ID is missing.

## Install

Requirements include Node.js ≥ 22.13, Codex CLI 0.172.x installed and logged in (`codex login`), and a git worktree by default.

The plugin ships a self-contained server bundle (`server/index.js`). Nothing is fetched from npm at install or run time.

### Claude Code

```bash
claude plugin marketplace add ExplodingKonjac/codex-the-nerd
claude plugin install codex-the-nerd@codex-the-nerd
```

### Antigravity

```bash
agy plugin install https://github.com/ExplodingKonjac/codex-the-nerd
```

Or from a checkout:

```bash
agy plugin install .
agy plugin validate . --strict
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
          "/absolute/path/to/codex-the-nerd/server/index.js",
          "mcp"
        ],
        "timeout": { "execution": 900000 }
      }
    }
  }
}
```

OpenCode exposes the tools as `codex_spawn_subagent`, `codex_wait_subagent`, etc.

Check the environment at any time from a checkout:

```bash
node server/index.js doctor
```

## The delegation loop

1. Call **`spawn_subagent`** with the goal, constraints, and acceptance criteria. Save the returned `subagent_id`.
2. Call **`wait_subagent`** or **`wait_subagents`** for status and final reports. Use **`get_subagent_history`** for a brief activity check, with an optional `limit` (default 10, max 100).
3. Verify the result in the workspace. Use **`send_input`** for follow-ups, **`interrupt_subagent`** to stop a running task, or **`delete_subagent`** (`confirm: true`) to clean up finished subagents you no longer need.

The local database preserves IDs across restarts. Find saved tasks with `list_subagents`. See the [0.4.0 upgrade guide](docs/migration-0.4.md) to migrate conversations from 0.3.x.

## MCP surface

| Tool | Purpose |
| --- | --- |
| `spawn_subagent` | Start a task and return a durable ID |
| `send_input` | Continue the conversation or explicitly steer a running task |
| `wait_subagent` | Wait for the latest task and its final report |
| `wait_subagents` | Check status and final reports for several tasks |
| `get_subagent_history` | Read brief previews of recent messages, commands, file changes, and tool calls |
| `interrupt_subagent` | Request interruption of the active task |
| `delete_subagent` | Permanently delete a subagent's Codex conversation and local record (`confirm: true`) |
| `list_subagents` | Find tasks registered in a workspace |

The unified `use-codex-the-nerd` skill ships in the plugin; the MCP server exposes tools only so the main agent can craft task prompts freely.

## Safety

- Default sandbox is `workspace-write`.
- Default approvals are Codex `on-request` routed to `auto_review`; escalation requests are risk-reviewed by Codex.
- Interactive approval requests that reach the server are declined and logged.
- A workspace must exist, be a directory, and not be `/`, the home directory itself, or a `.git` path; symlinks are resolved.
- The Codex sandbox confines writes to the session workspace.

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

The repository is also a **fusion plugin package**: the repository root is simultaneously a Claude Code plugin (and marketplace), an Antigravity plugin, and a portable Agent Plugins v1 package, sharing one set of skills. The same directory ships the single-file server bundle at `server/index.js`, so the plugin has no registry dependency. See [docs/architecture.md](docs/architecture.md).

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

`pnpm build` writes `server/index.js`; commit the result with your changes. CI fails when the committed bundle differs from a fresh build.

The protocol types are vendored from `codex-cli 0.172.0`. The app-server is experimental; see [docs/compatibility.md](docs/compatibility.md).

## Limitations

- stdio transport only in v1; no remote HTTP server or multi-user auth.
- Codex app-server protocol may drift; pin/verify the Codex version.
- No interactive approval bridge; use auto-review or `approvals: "never"`.
- OpenCode requires a manual MCP entry; no OpenCode plugin adapter is shipped.
- Node.js must be installed; there is no standalone binary.

## License

Apache-2.0. See [LICENSE](LICENSE).
