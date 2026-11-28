---
name: delegate-debugging
description: Delegate a reproducible failure to a Codex nerd for root-cause analysis, a minimal fix, and a regression test. Use when there is a command, test, or stack trace that fails; not when the problem is an unclear product requirement.
---

# Delegate a debugging task

1. Call `start_session` in the workspace. Use **Sol** by default; **Astra** for concurrency, memory, or cross-service failures that resisted a first attempt.
2. Call `send_task` with:
   - the exact reproduction command and observed vs expected behavior;
   - the relevant error output or stack trace;
   - constraints (do not change public APIs, do not disable the test);
   - acceptance: failing case now passes, regression test added, relevant suite green.
3. Call `wait_for_turn`. If it returns `running`, check the latest step; if the nerd is exploring the wrong area, call `interrupt_turn` and send a corrected assignment.
4. Verify independently: run the reproduction and the full relevant test suite. Read `get_changes` and confirm the fix addresses the root cause rather than hiding the symptom.
5. Keep the session for a follow-up regression or detach it.
