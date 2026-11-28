---
name: delegate-code-review
description: Delegate a demanding, evidence-based code review of a diff, commit, or branch to a Codex nerd. Use when concrete findings and file:line evidence are wanted; not for vague style opinions.
---

# Delegate a code review

1. Call `start_session` in the repository workspace. Use **Sol** for normal reviews; escalate to **Astra** for security-sensitive or deeply concurrent changes.
2. Prefer the native review tool:
   - `review_changes` with `target: "uncommittedChanges"` for the working tree;
   - `target: "baseBranch"` plus `branch` for a branch diff;
   - `target: "commit"` plus `sha`;
   - `target: "custom"` plus instructions for a focused audit.
   It starts a review turn; then call `wait_for_turn`.
3. Alternatively, use `send_task` with the diff scope and explicit review criteria: correctness, security, data loss, concurrency, error handling, missing tests. Require `file:line`, severity, failure scenario, and a suggested fix.
4. Treat findings as claims: open the referenced code, confirm the failure scenario, and re-run tests before reporting. Do not let the nerd edit files during a review.
5. Close or detach the session when done.
