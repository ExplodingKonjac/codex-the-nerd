---
name: delegate-verification
description: Delegate independent verification of a claim, fix, or migration to a Codex nerd that re-runs commands and reports raw evidence. Use when you need a second pair of eyes, not when you need new code written.
---

# Delegate verification

1. Call `start_session` in the workspace with `sandbox: "read-only"` when possible. Use **Sol**; **Astra** only for verification that requires deep reasoning.
2. Call `send_task` with the claim to verify and the exact commands or artifacts that would prove or disprove it. State explicitly: do not modify code; report `pass`, `fail`, or `blocked` with raw output.
3. Call `wait_for_turn` until it completes. If the nerd asks a blocking question, answer with the missing artifact rather than broadening the scope.
4. Do not accept a summary as evidence. Compare the commands it ran and their exit codes with your own run; inspect `get_transcript` for skipped checks.
5. Report only what was actually verified, and list what remains unverified.
