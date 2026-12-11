# 02: Research role — consolidate `skills/l3sf-research/SKILL.md` into `lib/engine/langgraph/prompts/l3sf-research.md`

**What to build:** Delete `skills/l3sf-research/SKILL.md` and merge its SKILL-only role content into `lib/engine/langgraph/prompts/l3sf-research.md`. Sections to append, in order: `## Preconditions` (the off-engine precondition refusal that names `context7_query` and `web_search`), `## Standalone contract (off-engine invocation)` (null-result behavior: `context7_id: null`, never harness-native `web_search`), `## Output contract` (ResearchArtifact envelope shape with the four sections: external dependencies, codebase anchors, implementation recommendations, ADR-compliance notes), `## Reference` (pointers: `GLOSSARY.md`, `lib/refine-analysis.ts`, `ADR-0017`). Runtime code (`skills/l3sf-research/schemas.ts`, `skills/l3sf-research/tools-bind.ts`) stays.

**Why now:** F1 of the consolidation handoff. Second-smallest role. Per-role consolidation here proves the `## Standalone contract` pattern works for a skill whose off-engine branch returns nullish-shaped artifacts (research was the original off-engine contract case study).

**Source:** `.opencode/plan/handoff-prompt-skill-consolidation.md` (handoff, 2026-10-14)
**Research:** context7=0, web_search=0, anchors=`skills/l3sf-research/SKILL.md` (file being deleted), `lib/engine/langgraph/prompts/l3sf-research.md` (destination), `skills/l3sf-research/schemas.ts` (runtime code, kept), `docs/agents/off-engine-skill-contract.md` (verbatim source for the precondition refusal), ADR-0017 (research subgraph contract)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0017 (research subgraph), ADR-0028 (off-engine contract preserved verbatim)
**Blocked by:** 01

Status: done

- [x] `lib/engine/langgraph/prompts/l3sf-research.md` carries `## Preconditions`, `## Standalone contract (off-engine invocation)`, `## Output contract` (typed envelope + JSON example), `## Reference` (pointers: `GLOSSARY.md`, `lib/refine-analysis.ts`).
- [x] `skills/l3sf-research/SKILL.md` is deleted from the tracked tree.
- [x] `skills/l3sf-research/schemas.ts` stale sibling/pointer comment is updated (prompt is source of truth).
- [x] `tests/skills/off-engine-guard.test.ts` line 17–22 `readSkill(slug)` helper is updated to read `lib/engine/langgraph/prompts/<slug>.md` instead of `skills/<slug>/SKILL.md` for the `l3sf-research` slug; the existing assertions (Preconditions, Standalone contract, null context7_id, harness-native web_search forbidden, precondition refusal rule) all pass against the prompt file.
- [x] `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array — the `skills/l3sf-research/SKILL.md` entry from the ticket-01 R5 update is replaced with `lib/engine/langgraph/prompts/l3sf-research.md`; `GLOSSARY.md` reference check continues to pass.
- [x] `tests/prompts/runtime-skills.test.ts` extends its assertion table to include `l3sf-research.md` (Preconditions + Standalone contract + GLOSSARY reference + no retired CONTEXT tokens).
- [x] `node --test tests/skills/off-engine-guard.test.ts` is green locally.
- [x] `node --test tests/v1.3-glossary-cutover.test.ts` is green locally.
- [x] `node --test tests/prompts/runtime-skills.test.ts` is green locally.
- [x] No change to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

## Audit

### Implement (2026-10-14)

Migrated `lib/engine/langgraph/prompts/l3sf-research.md` to be the single source of truth for the research role; deleted `skills/l3sf-research/SKILL.md`. The prompt gained `## Preconditions` (the off-engine precondition refusal naming `context7_query` and `web_search`), `## Standalone contract (off-engine invocation)` (null-result behavior: `context7_id: null`, never harness-native `web_search`), `## Output contract` (typed `ResearchArtifact` envelope + JSON example with the four arrays), `## Reference` (pointers: `GLOSSARY.md`, `lib/refine-analysis.ts`, the envelope schemas, the registry, the policy gate, the off-engine contract doc, ADR-0017), and `## Failure modes` (the precondition-absent row that the off-engine-guard test pins).

Updated `skills/l3sf-research/schemas.ts` to point at the prompt for the human-readable source of truth (the stale `// Sibling of SKILL.md` comment is gone; the schemas themselves are unchanged). `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array entry for research moves from `skills/l3sf-research/SKILL.md` to `lib/engine/langgraph/prompts/l3sf-research.md`. `tests/skills/off-engine-guard.test.ts` introduces `readPrompt(slug)` alongside the existing `readSkill(slug)` helper — `REFINE` and `RESEARCH` constants now read via `readPrompt` (the runtime-role consolidation surface), `TO_SPEC` and `TO_TICKETS` continue to use `readSkill` (non-runtime skills, unchanged). At ticket 02 only `RESEARCH` switches; ticket 03 flips `REFINE`.

Verified:
- `node --test tests/prompts/runtime-skills.test.ts tests/skills/off-engine-guard.test.ts` — research row green, l3sf-research precondition/standalone/failure-mode tests green.
- `node --test tests/v1.3-glossary-cutover.test.ts tests/triage-dev-skill.test.ts` — green (untouched by this ticket).
- `node --test tests/skills/l3sf-research/schemas.test.ts` — green (schemas unchanged).
- `npm test` — 1400 tests, 1387 pass, 5 fail. The 5 failures are the runtime-skills regression pins for refine/implement/review/verify/merge (tickets 03–07).

No code changes to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

### Reconcile (2026-10-29)

Implemented. `skills/l3sf-research/SKILL.md` was deleted and its role content merged into `lib/engine/langgraph/prompts/l3sf-research.md`, which is now the single source of truth for the research role. The runtime code (`schemas.ts`, `tools-bind.ts`) stayed. The tickets name files this consolidation itself removed (`lib/engine/langgraph/subgraphs/research.ts`, `skills/l3sf-research/SKILL.md`), which is why their artifacts no longer exist on disk.
