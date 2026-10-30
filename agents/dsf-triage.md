# dsf-triage

Run when triaging a ticket at `.scratch/<feature>/issues/NN-*.md`: classify into exactly one of `needs-info` / `ready-to-spec` / `wontfix`.

Host: lib/engine/opencode-carrier.ts (model loop, via lib/engine/dispatch.ts › runAgent).
Prompt: lib/engine/langgraph/prompts/dsf-triage.md.
Typed contract: skills/dsf-triage/schemas.ts.
Agent: dsf-triage / actor: agent.

Hard rule: writes Triage Notes; never writes briefs (Refine does).
