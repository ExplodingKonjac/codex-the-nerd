---
name: delegate-algorithm
description: Delegate a constrained algorithm or mathematical programming problem to a Codex nerd that must state complexity, implement, validate edge cases, and provide a proof sketch. Use for hard reasoning with a checkable answer.
---

# Delegate an algorithm problem

1. Call `start_session` in the workspace. Use **Astra** when the problem is genuinely hard (non-obvious reduction, tight constraints, correctness proof); use **Sol** for standard competitive-programming tasks.
2. Call `send_task` with the full statement, input/output format, constraints, sample cases, and required deliverable (approach, code, complexity, proof sketch, edge-case validation).
3. Call `wait_for_turn`. For long solutions, poll rather than interrupting; if the approach is wrong, interrupt and provide the counterexample or constraint it missed.
4. Verify by compiling and running the samples, plus brute-force comparison on small random cases where possible. Check that the reported complexity actually matches the implementation.
5. Treat the proof sketch as a claim: look for unproven assumptions and missing edge cases before accepting it.
