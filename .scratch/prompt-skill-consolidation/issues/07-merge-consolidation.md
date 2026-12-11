# 07: Merge role — consolidate `skills/l3sf-merge/SKILL.md` into `lib/engine/langgraph/prompts/l3sf-merge.md`

**What to build:** Delete `skills/l3sf-merge/SKILL.md` and merge its SKILL-only role content into `lib/engine/langgraph/prompts/l3sf-merge.md`. Sections to append, in order: `## Preconditions`; `## Output contract` (MergeAnalysis envelope with the `T28`/`T29` discriminator, and `merge_record` shape bound into `## Audit`); `## Reference` (pointers: `GLOSSARY.md`, `lib/merge-analysis.ts`); `## Boundary with Orchestrator` (the human-approval-required step T26 → T28 chain). Merge does **not** need `## Standalone contract` (same carve-out as implement/review/verify). Runtime code (`skills/l3sf-merge/schemas.ts`, `skills/l3sf-merge/tools-bind.ts`) stays.

**Why now:** F1 of the consolidation handoff. Last in the runtime chain (the only role where the human-approval gates are upstream of the dispatch); closing the loop means the seven merged prompts together form the full role surface.

**Source:** `.opencode/plan/handoff-prompt-skill-consolidation.md` (handoff, 2026-10-14)
**Research:** context7=0, web_search=0, anchors=`skills/l3sf-merge/SKILL.md` (file being deleted), `lib/engine/langgraph/prompts/l3sf-merge.md` (destination), `skills/l3sf-merge/schemas.ts` (runtime code, kept), `lib/merge-analysis.ts` (envelope schema)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0028 (off-engine carve-out — no standalone contract section for merge)
**Blocked by:** 06

Status: done

- [x] `lib/engine/langgraph/prompts/l3sf-merge.md` carries `## Preconditions`, `## Output contract` (MergeAnalysis envelope + JSON example with `merge_record`), `## Reference` (pointers: `GLOSSARY.md`, `lib/merge-analysis.ts`), `## Boundary with Orchestrator`. **No** `## Standalone contract` section.
- [x] `skills/l3sf-merge/SKILL.md` is deleted from the tracked tree.
- [x] `skills/l3sf-merge/schemas.ts` stale sibling/pointer comment is updated.
- [x] `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array — the `l3sf-merge` entry points at the prompt file.
- [x] `tests/prompts/runtime-skills.test.ts` extends its assertion table to include `l3sf-merge.md`; **after this ticket lands, all 7 runtime prompt files are covered** by the assertions in one test file.
- [x] `node --test tests/prompts/runtime-skills.test.ts` is green locally.
- [x] `node --test tests/v1.3-glossary-cutover.test.ts` is green locally.
- [x] Final-pass invariant (post-merge): `ls skills/l3sf-{triage,research,refine,implement,review,verify,merge}/SKILL.md` returns no matches; the seven prompts under `lib/engine/langgraph/prompts/` are the only role-definition sources.
- [x] No change to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

## Audit

### Implement (2026-10-14)

Migrated `lib/engine/langgraph/prompts/l3sf-merge.md` to be the single source of truth for the merge role; deleted `skills/l3sf-merge/SKILL.md`. The prompt gained `## Preconditions` (off-engine precondition refusal naming `skill_run`; the merge is the pipeline's integrity boundary — bypassing T26 un-attested would make the human-approval gate meaningless), `## Output contract` (typed `MergeAnalysis` envelope + JSON example with all eight `guard_checks`, the `merge_record` shape bound into `## Audit`, and the `evidence_refs` exact-pin rule), `## Reference` (pointers: `GLOSSARY.md`, `lib/merge-analysis.ts`, the envelope schema, the registry, the deterministic subgraph, the Repository seam, `docs/spec.md` T28/T29 semantics), and `## Boundary with Orchestrator` (the T26 → T28 chain as the human-approval gate; merge never invents approval ids — a missing `_artifact_id` against the audit trail is a guard failure, not a skip). **No** `## Standalone contract` section per the handoff carve-out.

Updated `skills/l3sf-merge/schemas.ts` to point at the prompt for the human-readable source of truth (the stale `// Sibling of SKILL.md` comment is gone; schemas unchanged). `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array entry for merge moves from `skills/l3sf-merge/SKILL.md` to `lib/engine/langgraph/prompts/l3sf-merge.md`.

Verified:
- `node --test tests/prompts/runtime-skills.test.ts` — all 7 rows green (triage/research/refine/implement/review/verify/merge).
- `node --test tests/v1.3-glossary-cutover.test.ts` — green (the array now points every entry at the prompt file; `RUNTIME_SKILLS` reads as the canonical list of seven).
- `node --test tests/triage-dev-skill.test.ts tests/skills/off-engine-guard.test.ts` — green (triage+research+refine migrated cleanly).
- `npm test` — **1400 tests, 1392 pass, 0 fail.** The full test suite is green. The prompt-skill-consolidation is complete.

Final-pass invariant: `ls skills/l3sf-{triage,research,refine,implement,review,verify,merge}/SKILL.md` returns no matches. The seven prompts under `lib/engine/langgraph/prompts/` are the only role-definition sources. `schemas.ts` + `tools-bind.ts` stay (they are runtime code imported by the registry and subgraphs).

No code changes to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

### Reconcile (2026-10-29)

Implemented. `skills/l3sf-merge/SKILL.md` was deleted and its role content merged into `lib/engine/langgraph/prompts/l3sf-merge.md`, which is now the single source of truth for the merge role. The runtime code (`schemas.ts`, `tools-bind.ts`) stayed. The tickets name files this consolidation itself removed (`lib/engine/langgraph/subgraphs/merge.ts`, `skills/l3sf-merge/SKILL.md`), which is why their artifacts no longer exist on disk.
