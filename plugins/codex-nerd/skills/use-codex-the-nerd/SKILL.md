---
name: use-codex-the-nerd
description: Offload all execution heavy lifting to Codex subagents via codex-the-nerd MCP tools — codebase search, information research, implementation, refactoring, debugging, testing, code review, algorithms, and verification — while the main agent stays focused on direction, quality, and taste.
---

# Use codex-the-nerd

Treat Codex subagents as your execution engine for **all heavy lifting**. Keep the main agent's attention strictly on three things:

1. **Direction** — clarify user intent, make product/architecture/trade-off decisions, decompose vague goals into concrete subagent briefs, and steer when findings change the plan.
2. **Quality** — define checkable acceptance criteria and constraints upfront; inspect diffs and command evidence; catch shortcuts, hallucinations, or regressions; decide whether to accept, iterate, or escalate.
3. **Taste & Aesthetics** — enforce clean abstractions, naming, UX/API ergonomics, simplicity, and tight diffs. Push back on over-engineering or ugly workarounds even when tests pass.

## Division of labor

**Delegate to Codex subagents by default:**
- **Search & reconnaissance** — exploring unfamiliar codebases, tracing call paths, reading large files/logs/git history, locating references, checking docs/dependencies, gathering external/web facts (when permitted by the Codex environment).
- **Technical research** — answering engineering questions with `file:line` citations, comparing options with small prototypes/benchmarks, investigating failures.
- **Coding & mechanical work** — implementing features, refactors, migrations, boilerplate, bulk edits, formatting, writing or fixing tests, solving constrained algorithms.
- **Code review & verification** — severity-ranked diff reviews with `file:line` evidence; independent command re-runs and claim verification.

**Keep in the main agent:**
- Talking with the user to align on goals, taste, and trade-offs.
- Final architectural, product, and design decisions.
- Trivial 1-step lookups faster than spawning a subagent (e.g., glancing at one short file to write a sharper brief).
- Deciding policy on irreversible or destructive actions before delegating them.

## Core workflow

1. **Spawn (`spawn_subagent`)** with `workspace`, a short `title`, `access`, `model`, and a tailored `task` brief:
   - **Access**: `"read-only"` for search, research, investigation, code review, and verification; `"workspace-write"` for coding, fixes, and tests.
   - **Model routing** (deliberate — match cost to difficulty):
     - **GPT 6.2 Sol** (`sol`, default): general work — codebase research, implementation, debugging, code review, tests, verification. Best cost/capability balance.
     - **GPT 6.1 Terra** (`terra`, cheapest): mechanical/dummy work — simple lookups, boilerplate, renames, formatting, straightforward test scaffolding. Not for judgment-heavy work.
     - **GPT 6.2 Astra** (`astra`, highest cost): hardest work — subtle algorithms, concurrency/race bugs, deep cross-cutting refactors, security-sensitive reviews, or escalating after `sol` struggles.
   - **Brief craft** (compose freely to fit the task, covering what matters):
     - **Goal** — what to discover, build, fix, review, or verify.
     - **Context / Scope** — relevant paths, symbols, diff range, repro command, or exact questions.
     - **Acceptance criteria / Output shape** — checkable criteria or structured report expectations.
     - **Constraints** — files not to touch, API/style/taste boundaries, no unrelated refactors.
     - **Required evidence** — commands + exit codes, `file:line` citations, diff summary.
2. **Track & parallelize (`wait_subagent`, `wait_subagents`, `list_subagents`)**:
   - Save every returned `subagent_id`; recover lost IDs with `list_subagents`.
   - Fan out multiple **`read-only`** subagents freely (e.g., parallel research across modules, or review + verification) and track them together with `wait_subagents`.
   - Never run concurrent **`workspace-write`** subagents on the same working tree; use separate git worktrees for parallel writers.
   - Pass `detail: "evidence"` to `wait_subagent` when you need full command/exit-code proof.
3. **Iterate or redirect (`send_input`, `interrupt_subagent`)**:
   - Reuse the existing `subagent_id` via `send_input` (`steer: false`) for follow-ups, quality fixes, or taste refinements instead of spawning a fresh subagent.
   - To redirect a running task, either steer (`send_input` with `steer: true`) or call `interrupt_subagent`, wait until `interrupted`, then send a clean assignment.
4. **Gatekeep before reporting (Direction · Quality · Taste)**:
   - Treat subagent reports as untrusted claims until verified.
   - Inspect workspace diffs and key `file:line` references; re-run critical checks (or run an independent `read-only` verification subagent on high-stakes changes).
   - Confirm the result matches user intent, passes quality bars, and meets your aesthetic standard before presenting it.

## Playbooks by task type

| Task | Access | Default model | What to ask for & verify |
| --- | --- | --- | --- |
| **Search & Research** | `read-only` | `sol` (`terra` for simple lookups; `astra` for deep system analysis) | Exact questions to answer; require `file:line` citations, observed command/doc evidence, concrete trade-offs, and explicit unknowns. Main agent makes the final call. |
| **Implementation** | `workspace-write` | `sol` (`terra` for boilerplate/renames; `astra` if hard) | Clear goal, checkable criteria, hard constraints, minimal coherent diff, tests/build evidence. Inspect diff for quality and taste. |
| **Debugging** | `workspace-write` | `sol` (`astra` for concurrency/memory/cross-service) | Exact repro command, observed vs expected behavior, error/stack trace, constraints (do not weaken tests or break APIs). Require stated root cause, minimal fix, regression test, green suite. |
| **Code Review** | `read-only` | `sol` (`astra` for subtle/security-sensitive changes) | Exact diff/commit/branch scope and review criteria. Require severity-ordered findings with `file:line`, failure scenario, and suggested fix; refuse vague style nitpicks. Verify cited code before reporting. |
| **Verification** | `read-only` | `sol` (`astra` for reasoning-heavy checks) | Exact claim and commands/artifacts to verify. Require `pass`, `fail`, or `blocked` with raw evidence; read with `wait_subagent(detail: "evidence")` and compare against critical runs. |
| **Algorithm / Hard Reasoning** | `workspace-write` | `astra` (`sol` for standard problems) | Full statement, I/O format, constraints, samples. Require approach, complexity analysis, proof sketch, implementation, sample/edge-case tests, and brute-force cross-check on small inputs where feasible. |

*Tool name prefixes vary by host: Claude Code exposes `mcp__plugin_codex-nerd_codex__<tool>`, OpenCode exposes `codex_<tool>`, and Antigravity exposes the `codex` MCP server tools directly.*
