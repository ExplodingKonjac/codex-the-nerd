---
name: delegate-debugging
description: Delegate a reproducible failure to a Codex nerd for root-cause analysis, a minimal fix, and a regression test. Use when there is a command, test, or stack trace that fails; not when the problem is an unclear product requirement.
---

# Delegate a debugging task

1. Call `spawn_subagent` in the workspace. Use **Sol** by default and **Astra** for hard concurrency, memory, or cross-service failures. Put these details in `task`:
   - the exact reproduction command and observed vs expected behavior;
   - the relevant error output or stack trace;
   - constraints (do not change public APIs, do not disable the test);
   - acceptance: failing case now passes, regression test added, relevant suite green.
2. Call `wait_subagent`. To change direction, explicitly steer with `send_input`, or interrupt and wait before sending a replacement assignment.
3. Re-run the reproduction and relevant tests. Inspect the workspace diff and confirm the fix addresses the root cause.
