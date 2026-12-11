# 05: Review role — consolidate `skills/l3sf-review/SKILL.md` into `lib/engine/langgraph/prompts/l3sf-review.md`

**What to build:** Delete `skills/l3sf-review/SKILL.md` and merge its SKILL-only role content into `lib/engine/langgraph/prompts/l3sf-review.md`. Sections to append, in order: `## Preconditions`; `## Output contract` (ReviewAnalysis envelope with `review_finding` records — `blocking` / `non_blocking` / `informational` — and the `T17`/`T18`/`T19` discriminator); `## Reference` (pointers: `GLOSSARY.md`, `lib/review-analysis.ts`); `## Boundary with Verify` (review's hand-off to verify at T18). Review does **not** need `## Standalone contract` (same carve-out as implement). Runtime code (`skills/l3sf-review/schemas.ts`, `skills/l3sf-review/tools-bind.ts`) stays.

**Why now:** F1 of the consolidation handoff. Pairs with ticket 06 (verify) — both review-side roles; landing them together in sequence keeps the review↔verify handoff wording consistent.

**Source:** `.opencode/plan/handoff-prompt-skill-consolidation.md` (handoff, 2026-10-14)
**Research:** context7=0, web_search=0, anchors=`skills/l3sf-review/SKILL.md` (file being deleted), `lib/engine/langgraph/prompts/l3sf-review.md` (destination), `skills/l3sf-review/schemas.ts` (runtime code, kept), `lib/review-analysis.ts` (envelope schema)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0028 (off-engine carve-out — no standalone contract section for review)
**Blocked by:** 04

Status: done

- [x] `lib/engine/langgraph/prompts/l3sf-review.md` carries `## Preconditions`, `## Output contract` (ReviewAnalysis envelope + JSON example with `review_finding` records and three severity levels), `## Reference` (pointers: `GLOSSARY.md`, `lib/review-analysis.ts`), `## Boundary with Verify`. **No** `## Standalone contract` section.
- [x] `skills/l3sf-review/SKILL.md` is deleted from the tracked tree.
- [x] `skills/l3sf-review/schemas.ts` stale sibling/pointer comment is updated.
- [x] `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array — the `l3sf-review` entry points at the prompt file.
- [x] `tests/prompts/runtime-skills.test.ts` extends its assertion table to include `l3sf-review.md`.
- [x] `node --test tests/prompts/runtime-skills.test.ts` is green locally.
- [x] `node --test tests/v1.3-glossary-cutover.test.ts` is green locally.
- [x] No change to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

## Audit

### Implement (2026-10-14)

Migrated `lib/engine/langgraph/prompts/l3sf-review.md` to be the single source of truth for the review role; deleted `skills/l3sf-review/SKILL.md`. The prompt gained `## Preconditions` (off-engine precondition refusal naming `skill_run`; the review verdict is bound to the audit-log stamp at T18), `## Output contract` (typed `ReviewAnalysis` envelope + JSON example with `result`/`severity` constraints and `reviewed_commit_sha` exact-pin rule), `## Reference` (pointers: `GLOSSARY.md`, `lib/review-analysis.ts`, the envelope schema, the registry, the subgraph, `agents/l3sf-orchestrator.md`, `docs/agents/code-review.md`), and `## Boundary with Verify` (review evaluates; verify exercises — `blocking`-finding contract at T17, `human_decision_required` path at T19). **No** `## Standalone contract` section per the handoff carve-out.

Updated `skills/l3sf-review/schemas.ts` to point at the prompt for the human-readable source of truth (the stale `// Sibling of SKILL.md` comment is gone; schemas unchanged). `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array entry for review moves from `skills/l3sf-review/SKILL.md` to `lib/engine/langgraph/prompts/l3sf-review.md`.

Verified:
- `node --test tests/prompts/runtime-skills.test.ts` — review row green; verify/merge still fail (tickets 06–07).
- `node --test tests/v1.3-glossary-cutover.test.ts tests/triage-dev-skill.test.ts tests/skills/off-engine-guard.test.ts` — green.

No code changes to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

### Reconcile (2026-10-29)

Implemented. `skills/l3sf-review/SKILL.md` was deleted and its role content merged into `lib/engine/langgraph/prompts/l3sf-review.md`, which is now the single source of truth for the review role. The runtime code (`schemas.ts`, `tools-bind.ts`) stayed. The tickets name files this consolidation itself removed (`lib/engine/langgraph/subgraphs/review.ts`, `skills/l3sf-review/SKILL.md`), which is why their artifacts no longer exist on disk.
