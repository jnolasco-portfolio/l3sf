---
status: accepted
---

# Per-ticket serialization (global mutex over ticket files)

At most one ticket is in active execution across the Factory at any moment. The Orchestrator enforces this as a global mutex over ticket files using `flock`. Serialization is required independent of the LLM runtime's `--np 1` constraint.

**Considered options:**
- *Per-sub-agent-call serialization* (multiple tickets in flight, only one Sub-agent runs at a time) — rejected: complicates the audit log and offers parallelism the local LLM cannot actually exploit.
- *Per-state-transition serialization* (transitions serialized, ticket execution parallel) — rejected: same reasoning; the complexity is not justified.
- *Per-inference serialization* (every LLM call queued behind one global mutex) — rejected: llama.cpp's `--np 1` already enforces this at the runtime layer; duplicating it in software is redundant.
- *No serialization* — rejected: violates the user's stated requirement that the Factory enforce serialization in software.

**Consequences:**
- Throughput is bounded to one ticket at a time, which is acceptable given the local LLM constraint and the human-gate pause model.
- The `flock` is acquired per ticket file, so multiple distinct tickets can coexist in `.scratch/` even though only one is in active execution at any moment.
- The Orchestrator's mutex is held during the entire active execution of a ticket, including human-gate pauses; this is intentional to preserve "one ticket in flight" semantics across the full Workflow, not just across Sub-agent invocations.
