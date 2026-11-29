---
name: delegate-algorithm
description: Delegate a constrained algorithm or mathematical programming problem to a Codex nerd that must state complexity, implement, validate edge cases, and provide a proof sketch. Use for hard reasoning with a checkable answer.
---

# Delegate an algorithm problem

1. Call `spawn_subagent` with the workspace, full statement, input/output format, constraints, samples, and required deliverables. Choose **Astra** for genuinely hard problems and **Sol** for standard tasks.
2. Call `wait_subagent` with the returned ID. If the approach needs correction, use `send_input` with the missing counterexample or constraint.
3. Compile and run the samples, compare against brute force on small inputs where possible, and verify the reported complexity and proof.
