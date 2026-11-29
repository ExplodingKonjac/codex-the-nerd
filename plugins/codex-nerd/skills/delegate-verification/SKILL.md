---
name: delegate-verification
description: Delegate independent verification of a claim, fix, or migration to a Codex nerd that re-runs commands and reports raw evidence. Use when you need a second pair of eyes, not when you need new code written.
---

# Delegate verification

1. Call `spawn_subagent` with `access: "read-only"`. Use **Sol** for most work and **Astra** for verification that requires deep reasoning.
2. Include the claim and the exact commands or artifacts that would verify it in `task`. Ask for `pass`, `fail`, or `blocked` and the supporting evidence.
3. Call `wait_subagent` with `detail: "evidence"`. Compare the observed commands and exit codes with your own run. Report what was verified and what remains open.
