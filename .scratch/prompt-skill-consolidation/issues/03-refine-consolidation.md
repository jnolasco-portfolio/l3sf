# 03: Refine role — consolidate `skills/l3sf-refine/SKILL.md` into `lib/engine/langgraph/prompts/l3sf-refine.md`

**What to build:** Delete `skills/l3sf-refine/SKILL.md` and merge its SKILL-only role content into `lib/engine/langgraph/prompts/l3sf-refine.md`. Sections to append, in order: `## Preconditions` (off-engine precondition refusal naming `skill_run`), `## Standalone contract (off-engine invocation)` (skip-research-phase, no `spec.md` write, no auto-chain to `l3sf-research`), `## Output contract` (RefineAnalysis envelope shape and the 18-element `elements` array, per `SPEC_ELEMENTS` in `lib/refine-analysis.ts`), `## Reference` (pointers: `GLOSSARY.md`, `lib/refine-analysis.ts`, `lib/refine-spec.ts`, `docs/adr/0004|0014|0015|0016|0017|0018|0019|0020|0025`, `envelope.md`), `## The 18-element spec template` (heading + numbered list, lifted verbatim — not a duplicate against `SPEC_ELEMENTS` in code because the prompt owns the human-facing definition). Runtime code (`skills/l3sf-refine/schemas.ts`, `skills/l3sf-refine/tools-bind.ts`) stays.

**Why now:** F1 of the consolidation handoff. Refine is the role with the richest constraint surface (18-element template + envelope + boundary with research); landing it after research means the `## Standalone contract` skip-research-phase wording lands in the prompt against an already-stabilized research prompt.

**Source:** `.opencode/plan/handoff-prompt-skill-consolidation.md` (handoff, 2026-10-14)
**Research:** context7=0, web_search=0, anchors=`skills/l3sf-refine/SKILL.md` (file being deleted), `lib/engine/langgraph/prompts/l3sf-refine.md` (destination), `skills/l3sf-refine/schemas.ts` (runtime code, kept), `skills/l3sf-refine/envelope.md` (sibling reference doc, kept), `lib/refine-analysis.ts` (`SPEC_ELEMENTS` + `SPEC_SECTION_HEADINGS`), `lib/refine-spec.ts` (`parseRefineSpec` consumer)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0017 (research subgraph — refine calls it), ADR-0028 (off-engine contract preserved verbatim)
**Blocked by:** 02

Status: done

- [x] `lib/engine/langgraph/prompts/l3sf-refine.md` carries `## Preconditions`, `## Standalone contract (off-engine invocation)`, `## Output contract` (RefineAnalysis envelope + JSON example), `## Reference` (pointers: `GLOSSARY.md`, `lib/refine-analysis.ts`, `lib/refine-spec.ts`, ADR list, `envelope.md`), `## The 18-element spec template`.
- [x] `skills/l3sf-refine/SKILL.md` is deleted from the tracked tree.
- [x] `skills/l3sf-refine/schemas.ts` stale sibling/pointer comment is updated.
- [x] `tests/skills/off-engine-guard.test.ts` line 17–22 `readSkill(slug)` helper updated for the `l3sf-refine` slug to point at `lib/engine/langgraph/prompts/l3sf-refine.md`; existing assertions (Preconditions, Standalone contract skipping research, no `spec.md`, precondition refusal) all pass against the prompt file.
- [x] `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array — the `l3sf-refine` entry points at the prompt file.
- [x] `tests/prompts/runtime-skills.test.ts` extends its assertion table to include `l3sf-refine.md`.
- [x] `envelope.md` sibling doc in `skills/l3sf-refine/` is preserved (it is referenced by the prompt's `## Reference`).
- [x] `node --test tests/skills/off-engine-guard.test.ts` is green locally.
- [x] `node --test tests/v1.3-glossary-cutover.test.ts` is green locally.
- [x] `node --test tests/prompts/runtime-skills.test.ts` is green locally.
- [x] No change to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

## Audit

### Implement (2026-10-14)

Migrated `lib/engine/langgraph/prompts/l3sf-refine.md` to be the single source of truth for the refine role; deleted `skills/l3sf-refine/SKILL.md` (the `envelope.md` sibling doc is preserved — the `## Reference` section points at it). The prompt gained the six sections in the handoff's prescribed order: `## Preconditions` (off-engine precondition refusal naming `skill_run`), `## Standalone contract (off-engine invocation)` (skips the research phase, forbids `spec.md` writes off-engine, refuses to auto-invoke `l3sf-research`), `## Output contract` (typed `RefineAnalysis` envelope + JSON example with `elements` covering all 18 element names), `## Reference` (pointers: `GLOSSARY.md`, `lib/refine-analysis.ts`, `lib/refine-spec.ts`, the envelope schema, the registry, the subgraph, `envelope.md`, the ADR list 0004/0014/0015/0016/0017/0018/0019/0020/0025, the off-engine contract doc), `## The 18-element spec template` (the canonical headings spelled out), and `## Boundary with Research` (refine calls `l3sf-research` at step 4; off-engine the call is skipped).

Updated `skills/l3sf-refine/schemas.ts` to point at the prompt for the human-readable source of truth (the stale `// Sibling of SKILL.md` comment is gone; schemas unchanged). `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array entry for refine moves from `skills/l3sf-refine/SKILL.md` to `lib/engine/langgraph/prompts/l3sf-refine.md`. `tests/skills/off-engine-guard.test.ts` line 30 `REFINE` constant switches from `readSkill("l3sf-refine")` to `readPrompt("l3sf-refine")` — the existing l3sf-refine precondition / standalone / hard-rules assertions now run against the prompt file (verbatim phrasing preserved across the consolidation: `Does **not**` style is required by the test regex).

Verified:
- `node --test tests/prompts/runtime-skills.test.ts tests/skills/off-engine-guard.test.ts tests/v1.3-glossary-cutover.test.ts` — all green for triage/research/refine; l3sf-refine precondition/standalone/hard-rules all green against the prompt.
- `npm test` — 1400 tests, 1388 pass, 4 fail. The 4 failures are the runtime-skills regression pins for implement/review/verify/merge (tickets 04–07).

### Reorder (2026-10-14)

Code review found `l3sf-refine.md` had the appended sections in the wrong order: `## Reference` and `## The 18-element spec template` sat ahead of `## Preconditions`, breaking the handoff's prescribed Preconditions → Standalone contract → Output contract → Reference → 18-element template → Boundary order. Reordered the six sections in-place; no content change, just heading order. All tests still green.

No code changes to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

### Reconcile (2026-10-29)

Implemented. `skills/l3sf-refine/SKILL.md` was deleted and its role content merged into `lib/engine/langgraph/prompts/l3sf-refine.md`, which is now the single source of truth for the refine role. The runtime code (`schemas.ts`, `tools-bind.ts`) stayed. The tickets name files this consolidation itself removed (`lib/engine/langgraph/subgraphs/refine.ts`, `skills/l3sf-refine/SKILL.md`), which is why their artifacts no longer exist on disk.
