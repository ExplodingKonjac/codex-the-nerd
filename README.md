# codex-the-nerd

**Codex is a brilliant nerd and a bad CEO.**

GPT-class models are exceptional at hard, standardized, strongly-rewarded tasks — implementing a precise plan, fixing a reproducible bug, reviewing a diff, writing tests, solving a constrained algorithm, verifying a migration. They are poor at setting goals, making global trade-offs, and deciding what "good" means.

`codex-the-nerd` wraps Codex as a **disciplined subagent MCP service**. The calling agent keeps ownership of goals and judgment; the nerd gets a bounded assignment, a strict contract, and the obligation to return evidence.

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
| **GPT 6.2 Sol** (`gpt-6.2-sol`, alias `sol`) | Economical, default | General work: implementation from a precise plan, code review, debugging, tests, verification. |
| **GPT 6.1 Terra** (`gpt-6.1-terra`, alias `terra`) | Cheapest | Dummy/mechanical work: boilerplate, renames, formatting, simple scaffolding. |

`list_models` returns the live Codex catalog and marks these curated tiers; it reports `routing_stale` if a curated id disappears.

## Install

Requirements: Node.js ≥ 20.19, Codex CLI 0.172.x installed and logged in (`codex login`), and a git worktree (recommended).

### Claude Code

```bash
claude plugin marketplace add ExplodingKonjac/codex-the-nerd
claude plugin install codex-nerd@codex-the-nerd
```

### Antigravity

```bash
git clone https://github.com/ExplodingKonjac/codex-the-nerd
agy plugin install ./codex-the-nerd/plugins/codex-nerd
agy plugin validate plugins/codex-nerd --strict
```

Or install the local directory: `agy plugin install ./plugins/codex-nerd`.

### OpenCode 2.x

```bash
opencode plugin add codex-the-nerd-opencode@0.1.0
```

Manual MCP config also works:

```jsonc
{
  "mcp": {
    "servers": {
      "codex": {
        "type": "local",
        "command": ["npx", "-y", "codex-the-nerd@0.1.0", "mcp"],
        "timeout": { "execution": 900000 }
      }
    }
  }
}
```

Check the environment at any time:

```bash
npx -y codex-the-nerd@0.1.0 doctor
```

## The delegation loop

1. **`start_session`** — create a Codex thread in the workspace. Choose a model, sandbox, and preset. The session receives the nerd contract.
2. **`send_task`** — send the goal plus checkable acceptance criteria, constraints, and required evidence. It returns a turn id immediately.
3. **`wait_for_turn`** — block until the turn ends (60s default, 300s max). On timeout it returns `running`; call it again. Progress notifications keep host idle timeouts alive.
4. **Verify** — inspect the `RESULT / CHANGES / EVIDENCE / RISKS / FOLLOW_UPS` report, `get_changes`, and re-run the claimed verification yourself.
5. **Manage** — `interrupt_turn` for a wrong direction, `fork_session` for a parallel alternative, `close_session` when finished.

Every turn is persisted by Codex. A session id is the Codex thread id, so sessions survive MCP restarts and can be resumed.

## MCP surface

| Tool | Purpose |
| --- | --- |
| `start_session` | Create a Codex thread bound to workspace, model, sandbox, and nerd contract |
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
- Workspaces must be inside allowed roots (MCP roots, `CODEX_NERD_ALLOWED_ROOTS`, or the process workspace).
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

The repository is also a **fusion plugin package**: `plugins/codex-nerd` is simultaneously a Claude Code plugin, an Antigravity plugin, and a portable Agent Plugins v1 package, sharing one set of skills. See [docs/architecture.md](docs/architecture.md).

## Development

```bash
pnpm install
pnpm gen:protocol     # regenerate app-server types from the installed Codex
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm check:plugins
pnpm check:versions
```

The protocol types are vendored from `codex-cli 0.172.0`. The app-server is experimental; see [docs/compatibility.md](docs/compatibility.md).

## Limitations

- stdio transport only in v1; no remote HTTP server or multi-user auth.
- Codex app-server protocol may drift; pin/verify the Codex version.
- No interactive approval bridge; use auto-review or `approvals: "never"`.
- OpenCode support targets V2 only (`@opencode/plugin` 2.x).
- The npm package must be published for plugin manifests to work; the repository itself is source-only.

## License

Apache-2.0. See [LICENSE](LICENSE).
