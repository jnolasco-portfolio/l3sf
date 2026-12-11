# l3sf-triage

Run when triaging a ticket at `.scratch/<feature>/issues/NN-*.md`: classify into exactly one of `needs-info` / `ready-to-spec` / `wontfix`.

Host: lib/engine/opencode-carrier.ts (model loop, via lib/engine/dispatch.ts › runAgent).
Prompt: lib/engine/langgraph/prompts/l3sf-triage.md.
Typed contract: skills/l3sf-triage/schemas.ts.
Agent: l3sf-triage / actor: agent.

Hard rule: writes Triage Notes; never writes briefs (Refine does).
