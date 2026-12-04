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
- **Coding & mechanical work** — implementing features, refactors, migrations, boilerplate, bulk edits, formatting, writing or updating tests (without running them), solving constrained algorithms.
- **Code review & verification** — severity-ranked diff reviews with `file:line` evidence, statically reviewing test correctness (and writing/supplementing tests when needed), running tests **only once**, and reporting all issues together via static analysis; independent command re-runs and claim verification.

**Keep in the main agent:**
- Talking with the user to align on goals, taste, and trade-offs.
- Final architectural, product, and design decisions.
- Trivial 1-step lookups faster than spawning a subagent (e.g., glancing at one short file to write a sharper brief).
- Deciding policy on irreversible or destructive actions before delegating them.

## Core workflow

1. **Spawn (`spawn_subagent`) — or reuse an existing persistent session**:
   - **Leverage session persistence (do not spawn blindly)**: Subagent sessions are **persistent** and retain full conversation history, explored files, and prior decisions across turns. Before calling `spawn_subagent`, check whether an existing subagent already holds relevant context (from saved `subagent_id`s or `list_subagents`) and continue it via `send_input`. Only spawn a fresh subagent when you need a genuinely separate workstream, a different `access` mode or `model` tier, independent judgment (e.g., an unbiased review/verification), or parallel fan-out.
   - **Parameters**: Pass `workspace`, a short `title`, `access`, `model`, and a tailored `task` brief:
   - **Access**: `"read-only"` for search, research, investigation, verification, and read-only code review; `"workspace-write"` for coding, fixes, and review tasks that also write or supplement tests.
   - **Model routing** (deliberate — match cost to difficulty):
     - **GPT 6.2 Sol** (`sol`, default): general work — codebase research, implementation, debugging, code review, tests, verification. Best cost/capability balance.
     - **GPT 6.1 Terra** (`terra`, cheapest): mechanical/dummy work — simple lookups, boilerplate, renames, formatting, straightforward test scaffolding. Not for judgment-heavy work.
     - **GPT 6.2 Astra** (`astra`, highest cost): hardest work — subtle algorithms, concurrency/race bugs, deep cross-cutting refactors, security-sensitive reviews, or escalating after `sol` struggles.
   - **Brief craft** (compose freely to fit the task, covering what matters):
     - **Goal** — what to discover, build, fix, review, or verify.
     - **Context / Scope** — relevant paths, symbols, diff range, repro command, or exact questions.
     - **Acceptance criteria / Output shape** — checkable criteria or structured report expectations.
     - **Constraints** — files not to touch, API/style/taste boundaries, no unrelated refactors.
     - **Required evidence** — commands + exit codes (for review/verification), `file:line` citations, diff summary.
   - **Execution vs. Review testing discipline (mandatory for efficiency)**:
     - **Execution / coding subagents**: May write or update tests as part of implementation, but the prompt **MUST explicitly forbid running any form of tests** (no unit, integration, or E2E test execution). Keep coding subagents focused on clean implementation rather than test-run loops.
     - **Review subagents**: Write or supplement tests as needed (using `access: "workspace-write"` when editing tests), **statically review test correctness** (verify assertions, edge cases, mocks, and that tests genuinely prove the intended behavior), run tests **strictly once**, and combine that single test result with static analysis to report **all issues in one comprehensive pass**.
2. **Track & parallelize (`wait_subagent`, `wait_subagents`, `list_subagents`)**:
   - Save every returned `subagent_id`; recover lost IDs with `list_subagents`.
   - Fan out multiple **`read-only`** subagents freely (e.g., parallel research across modules, or review + verification) and track them together with `wait_subagents`.
   - Never run concurrent **`workspace-write`** subagents on the same working tree; use separate git worktrees for parallel writers.
   - Call `get_subagent_history` with an explicit `limit` to inspect saved commands, exit codes, and file changes.
3. **Iterate or redirect (`send_input`, `interrupt_subagent`)**:
   - Take full advantage of persistent subagent context: reuse the existing `subagent_id` via `send_input` (`steer: false`) for follow-ups, rework, related subtasks in the same area, or quality/taste refinements instead of spawning a fresh subagent from scratch.
   - To redirect a running task, either steer (`send_input` with `steer: true`) or call `interrupt_subagent`, wait until `interrupted`, then send a clean assignment.
4. **Gatekeep before reporting (Architecture · Quality · Taste)**:
   - Treat subagent reports as untrusted claims until verified.
   - Inspect workspace diffs and key `file:line` references; verify review/test evidence (or run an independent `read-only` verification subagent on high-stakes changes).
   - **Architecture & aesthetic review**: After subagent work completes, examine the implementation from a **software engineering aesthetic and architectural perspective** — evaluate abstraction boundaries, cohesion/coupling, naming, API ergonomics, readability, simplicity, and absence of hacks or over-engineering — and explicitly **decide whether to send it back for rework** (via `send_input` or a targeted follow-up) before accepting or presenting it.

## Playbooks by task type

| Task | Access | Default model | What to ask for & verify |
| --- | --- | --- | --- |
| **Search & Research** | `read-only` | `sol` (`terra` for simple lookups; `astra` for deep system analysis) | Exact questions to answer; require `file:line` citations, observed command/doc evidence, concrete trade-offs, and explicit unknowns. Main agent makes the final call. |
| **Implementation** | `workspace-write` | `sol` (`terra` for boilerplate/renames; `astra` if hard) | Clear goal, checkable criteria, hard constraints, minimal coherent diff. Writing tests is allowed, but **prompt must explicitly forbid running any form of tests**. Main agent audits architecture & aesthetics and decides whether to rework. |
| **Debugging** | `workspace-write` | `sol` (`astra` for concurrency/memory/cross-service) | Exact repro context, observed vs expected behavior, error/stack trace, constraints (do not weaken tests or break APIs). Require stated root cause and minimal fix; writing a regression test is allowed, but **prompt must explicitly forbid running any form of tests** (defer the single test run to review). |
| **Code Review** | `read-only` (`workspace-write` if writing/supplementing tests) | `sol` (`astra` for subtle/security-sensitive changes) | Exact diff/commit/branch scope and review criteria. Write/supplement tests if needed, **statically review test correctness**, run tests **only once**, and combine with static analysis to report all findings in one severity-ordered pass with `file:line`, failure scenario, and suggested fix; refuse vague style nitpicks. Verify cited code before reporting. |
| **Verification** | `read-only` | `sol` (`astra` for reasoning-heavy checks) | Exact claim and commands/artifacts to verify. Require `pass`, `fail`, or `blocked` with raw evidence. Read the report with `wait_subagent` and compare it against saved evidence from `get_subagent_history`. |
| **Algorithm / Hard Reasoning** | `workspace-write` | `astra` (`sol` for standard problems) | Full statement, I/O format, constraints, samples. Require approach, complexity analysis, proof sketch, and implementation; writing sample/edge-case tests is allowed, but **prompt must explicitly forbid running any form of tests** (defer single-run execution to review). |

*Tool name prefixes vary by host: Claude Code exposes `mcp__plugin_codex-nerd_codex__<tool>`, OpenCode exposes `codex_<tool>`, and Antigravity exposes the `codex` MCP server tools directly.*
