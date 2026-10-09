# dsf-triage

Run when triaging a ticket at `.scratch/<feature>/issues/NN-*.md`: classify into exactly one of `needs-info` / `ready-to-spec` / `wontfix`.

Subgraph: lib/engine/langgraph/subgraphs/triage.ts (plan → toolLoop → emit → repair/give_up).
Prompt: lib/engine/langgraph/prompts/dsf-triage.md.
Typed contract: skills/dsf-triage/schemas.ts.
Skill: skills/dsf-triage/SKILL.md.
Agent: dsf-triage / actor: agent.

Hard rule: writes Triage Notes; never writes briefs (Refine does).
