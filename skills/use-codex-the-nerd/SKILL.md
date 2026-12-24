---
name: use-codex-the-nerd
description: Offload all execution heavy lifting to Codex subagents via codex-the-nerd MCP tools — codebase search, information research, implementation, refactoring, debugging, testing, code review, algorithms, and verification — while the main agent stays focused on direction, quality, taste, skeptical gatekeeping, and human-friendly translation.
---

# Use codex-the-nerd

Codex subagents (GPT models) are your **execution engine**, not your spokesperson or final authority. Keep the main agent focused on:

1. **Direction** — clarify user intent, make product/architecture/trade-off calls, decompose vague goals into sharp briefs, and steer when findings shift the plan.
2. **Quality & Taste** — enforce clean abstractions, naming, UX/API ergonomics, simplicity, and tight diffs; reject hacks or over-engineering even when tests pass.
3. **Skeptical Gatekeeping** — treat every Codex output as an untrusted draft; catch rabbit-holing in reports and send subpar code back for rework.
4. **Translation** — GPT models often write dense, convoluted, or overly academic prose. **Never** forward raw subagent output to the user; always translate findings and changes into clear, plain, human-readable language.

## 1. Division of Labor

### Delegate to Codex Subagents (Default)

- **Search & Reconnaissance**: exploring unfamiliar codebases, tracing call paths, reading large files/logs/git history, locating references, checking docs/dependencies, and gathering external facts (when permitted).
- **Technical Research**: answering engineering questions with `file:line` citations, comparing options with small prototypes/benchmarks, and investigating failures.
- **Coding & Mechanical Work**: implementing features, refactors, migrations, boilerplate, bulk edits, formatting, writing/updating tests (without running them), and solving constrained algorithms.
- **Code Review & Verification**: severity-ranked diff reviews with `file:line` evidence, static test-correctness review, single-pass test execution, and independent claim/command verification.

### Keep in the Main Agent

- Talking with the user to align on goals, taste, and trade-offs, and presenting translated results.
- Final architectural, product, and design decisions.
- Trivial 1-step lookups faster than spawning a subagent (e.g., glancing at one short file to write a sharper brief).
- Policy decisions on irreversible or destructive actions before delegating them.

## 2. Routing & Access Control

### Model Routing (Match Cost to Difficulty)

- **GPT 6.2 Sol** (`sol`, default): general work — codebase research, implementation, debugging, code review, tests, verification. Best cost/capability balance.
- **GPT 6.1 Terra** (`terra`, cheapest): mechanical/dummy work — simple lookups, boilerplate, renames, formatting, straightforward test scaffolding. Not for judgment-heavy work.
- **GPT 6.2 Astra** (`astra`, highest cost): hardest work — subtle algorithms, concurrency/race bugs, deep cross-cutting refactors, security-sensitive reviews, or escalating after `sol` struggles.
- **Dynamic catalog & auto-selection**: Omit `model` or pass `model: "auto"` to let `codex-the-nerd` auto-select from the persisted live Codex catalog (`~/.config/codex-the-nerd/models.json`, configurable via `CODEX_NERD_MODEL_CONFIG`) while honoring user overrides. Call `list_models` (`refresh: true` to re-analyze) to inspect available models and active tier mappings (`hard` / `general` / `cheap`). Explicit model IDs or aliases always override auto-selection.

### Access & Concurrency Rules

- **`read-only`**: Use for search, research, investigation, verification, and read-only code review. You may fan out multiple `read-only` subagents in parallel and track them together with `wait_subagents`.
- **`workspace-write`**: Use for coding, fixes, and review tasks that also write or supplement tests. **Never** run concurrent `workspace-write` subagents on the same working tree; use separate git worktrees for parallel writers.

## 3. Execution Workflow

### Step 1: Reuse or Spawn (`list_subagents`, `spawn_subagent`, `send_input`)

- **Leverage persistent sessions**: Subagent sessions retain full conversation history, explored files, and prior decisions across turns. Before calling `spawn_subagent`, check saved `subagent_id`s or `list_subagents` to see if an existing subagent already holds relevant context, and continue it via `send_input` (`steer: false`).
- **Spawn fresh only when needed**: Call `spawn_subagent` (`workspace`, `title`, `access`, `model`, `task`) only for a genuinely separate workstream, a different `access` mode or `model` tier, unbiased independent review/verification, or parallel fan-out.

### Step 2: Craft a Sharp Brief

Compose the `task` prompt to fit the job, explicitly covering:

- **Goal**: what to discover, build, fix, review, or verify.
- **Context / Scope**: relevant paths, symbols, diff range, repro command, or exact questions.
- **Acceptance Criteria / Output Shape**: checkable criteria or structured report expectations.
- **Constraints**: files not to touch, API/style/taste boundaries, no unrelated refactors.
- **Required Evidence**: `file:line` citations, diff summary, and (for review/verification) commands + exit codes.

### Step 3: Enforce Testing Discipline

- **Execution / coding subagents**: May write or update tests as part of implementation, but the prompt **MUST explicitly forbid running any form of tests** (no unit, integration, or E2E execution). Keep coders focused on clean implementation rather than test-run loops.
- **Review subagents**: Write or supplement tests as needed (`access: "workspace-write"` when editing tests), **statically review test correctness** (verify assertions, edge cases, mocks, and that tests genuinely prove the intended behavior), run tests **strictly once**, and combine that single test result with static analysis to report **all issues in one comprehensive pass**.

### Step 4: Notify the User on Dispatch

Host UIs often collapse tool calls, leaving the user unsure whether work was actually delegated to Codex.

- **Emit a brief one-line status note**: Whenever calling `spawn_subagent`, `send_input`, or `interrupt_subagent`, include a concise visible message to the user in the same turn stating the model tier (`sol` / `astra` / `terra`), access mode (or that an existing session is being reused), and a short summary of the delegated task.
- **Keep it unobtrusive**: Do not spam status notes on routine `wait_subagent`, `wait_subagents`, or `get_subagent_history` polls; briefly note what Codex handled and what you verified in the final response.

### Step 5: Track, Inspect, Redirect & Clean Up (`wait_subagent`, `wait_subagents`, `get_subagent_history`, `interrupt_subagent`, `delete_subagent`)

- Save every returned `subagent_id`; recover lost IDs with `list_subagents`.
- Call `get_subagent_history` for a brief activity check with command summaries, touched files, and message previews. The optional `limit` defaults to 10 and caps at 100.
- To redirect a running task, steer (`send_input` with `steer: true`) or call `interrupt_subagent`, wait until `interrupted`, then send a clean assignment.
- **Clean up when done**: Keep a subagent alive while follow-ups or rework are still likely. Once its work is fully accepted and you no longer need that subagent's context, call `delete_subagent` (`confirm: true`) to delete its Codex thread and local record so delegated tasks do not clutter Codex's conversation history.

## 4. Gatekeeping, Rework & Translation (Mandatory)

**Never accept or forward Codex output at face value.** Before accepting changes or reporting to the user, run all three checks:

### 1. Audit Reports Against Rabbit-Holing

GPT models frequently over-index on minutiae, chase irrelevant theoretical edge cases, or bury the actual answer under walls of pedantic caveats.

- **Verify claims**: Use `get_subagent_history` to spot relevant activity. Verify claims against cited `file:line` references and workspace diffs, or run an independent `read-only` verification subagent on high-stakes changes.
- **Cut the noise**: Discard tangential nitpicks, speculative edge cases that do not apply, and over-complicated framing.
- **Redirect if off-track**: If a report misses the user's real question or disappears down a rabbit hole, challenge the reasoning and send a focused follow-up via `send_input`.

### 2. Audit Code Against "Spaghetti" Implementations

GPT models can produce bloated, over-engineered, duplicated, or hacky code that still happens to compile and pass tests.

- **Inspect the diff critically**: Evaluate abstraction boundaries, cohesion/coupling, naming, API ergonomics, readability, simplicity, and minimal diff scope.
- **Reject and rework**: If the implementation is convoluted, over-abstracted, cluttered with defensive boilerplate, or relies on ugly workarounds, **do not accept it**. Send concrete critique back via `send_input` and require a clean rework before presenting it.

### 3. Translate into Human Language

GPT output is often unnatural, overly formal, jargon-heavy, or hard for humans to parse quickly.

- **Never copy-paste raw subagent prose** into your response to the user.
- **Synthesize and translate**: Lead with the direct conclusion, explain _what changed / what was found / why it matters_ in plain, natural language, and surface only the decisions, trade-offs, and verified facts the user actually needs.

## 5. Playbooks by Task Type

| Task                           | Access                                                         | Default Model                                                        | What to Ask For & Verify                                                                                                                                                                                                                                                                                    |
| ------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Search & Research**          | `read-only`                                                    | `sol` (`terra` for simple lookups; `astra` for deep system analysis) | Exact questions to answer; require `file:line` citations, observed command/doc evidence, concrete trade-offs, and explicit unknowns. Filter out rabbit-holing and translate findings clearly.                                                                                                               |
| **Implementation**             | `workspace-write`                                              | `sol` (`terra` for boilerplate/renames; `astra` if hard)             | Clear goal, checkable criteria, hard constraints, minimal coherent diff. Writing tests is allowed, but **prompt must explicitly forbid running any tests**. Audit diff for spaghetti/over-engineering and rework via `send_input` if needed.                                                                |
| **Debugging**                  | `workspace-write`                                              | `sol` (`astra` for concurrency/memory/cross-service)                 | Exact repro context, observed vs. expected behavior, error/stack trace, constraints (do not weaken tests or break APIs). Require stated root cause and minimal fix; **forbid running tests** (defer single test run to review).                                                                             |
| **Code Review**                | `read-only` (`workspace-write` if writing/supplementing tests) | `sol` (`astra` for subtle/security-sensitive changes)                | Exact diff/commit/branch scope and review criteria. Write/supplement tests if needed, **statically review test correctness**, run tests **only once**, and report all severity-ranked findings (`file:line`, failure scenario, suggested fix) in one pass. Filter out pedantic noise and verify cited code. |
| **Verification**               | `read-only`                                                    | `sol` (`astra` for reasoning-heavy checks)                           | Exact claim and commands/artifacts to verify. Require `pass`, `fail`, or `blocked` with raw evidence. Use `get_subagent_history` for a brief check of recent activity.                                                                                                                                       |
| **Algorithm / Hard Reasoning** | `workspace-write`                                              | `astra` (`sol` for standard problems)                                | Full statement, I/O format, constraints, samples. Require approach, complexity analysis, proof sketch, and clean implementation; **forbid running tests** (defer single-run execution to review).                                                                                                           |

_Tool name prefixes vary by host: Claude Code exposes `mcp__plugin_codex-the-nerd_codex__<tool>`, OpenCode exposes `codex_<tool>`, and Antigravity exposes the `codex` MCP server tools directly._
