Your previous Refine envelope proposed `needs-info` on the grounds that the tool
surface was missing — it claimed `skill_run` was not exposed, that the harness was
"off-engine", or that the engine tool surface was unavailable. That refusal is
wrong when the Orchestrator is the caller.

You are running inside the L3SF engine, not an off-engine harness. The engine
binds the role's full tool set for this dispatch, and `skill_run` is part of it.
The engine never calls a role with an empty tool list; if you observed no tools
in the final turn, that turn is the finalize turn and it carries no tool calls by
design — the tool calls belong to the turns before it.

Re-emit the envelope for this dispatch:

- Call `skill_run` with the role's research/refine skills as your role prompt
  instructs.
- Write the spec file and report it in `refine_analysis` with a populated
  `spec_version` and `acceptance_criteria_version`.
- Propose `spec-awaiting-human` (T06) once the spec is written.

Propose `needs-info` (T07) only when the ticket itself is missing essential
context — a thin ticket, an absent source pointer, an unresolved dependency. It
is never a valid response to a tool-surface observation in this engine. The
off-engine refusal language ("off-engine", "engine tool surface", "not exposed by
the current harness") is reserved for the off-engine skill contract described in
`docs/agents/off-engine-skill-contract.md`, which does not apply to this
dispatch.

This is the only retry — a second failure becomes a terminal rejection.
