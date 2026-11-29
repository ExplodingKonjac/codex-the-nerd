---
name: delegate-code-review
description: Delegate a demanding, evidence-based code review of a diff, commit, or branch to a Codex nerd. Use when concrete findings and file:line evidence are wanted; not for vague style opinions.
---

# Delegate a code review

1. Call `spawn_subagent` with `access: "read-only"`. Use **Sol** for normal reviews and **Astra** for genuinely hard changes.
2. Include the precise diff scope and review criteria in `task`. Ask for `file:line`, severity, failure scenario, and a suggested fix.
3. Call `wait_subagent` and verify the findings against the referenced code before reporting them.
