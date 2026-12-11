# 06: Verify role — consolidate `skills/l3sf-verify/SKILL.md` into `lib/engine/langgraph/prompts/l3sf-verify.md`

**What to build:** Delete `skills/l3sf-verify/SKILL.md` and merge its SKILL-only role content into `lib/engine/langgraph/prompts/l3sf-verify.md`. Sections to append, in order: `## Preconditions`; `## Output contract` (VerificationAnalysis envelope with the `T20`/`T21`/`T23` discriminator); `## Reference` (pointers: `GLOSSARY.md`, `lib/verify-analysis.ts`); `## Boundary with Review` (the verification-context carry-over: each acceptance criterion's pass/fail/not_run/blocked state at the T18 commit). Verify does **not** need `## Standalone contract` (same carve-out as implement/review). Runtime code (`skills/l3sf-verify/schemas.ts`, `skills/l3sf-verify/tools-bind.ts`) stays.

**Why now:** F1 of the consolidation handoff. Verifies the boundary-with-prior-role pattern (`Boundary with Review`) lands cleanly when both roles' prompts are owned separately.

**Source:** `.opencode/plan/handoff-prompt-skill-consolidation.md` (handoff, 2026-10-14)
**Research:** context7=0, web_search=0, anchors=`skills/l3sf-verify/SKILL.md` (file being deleted), `lib/engine/langgraph/prompts/l3sf-verify.md` (destination), `skills/l3sf-verify/schemas.ts` (runtime code, kept), `lib/verify-analysis.ts` (envelope schema)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0028 (off-engine carve-out — no standalone contract section for verify)
**Blocked by:** 05

Status: done

- [x] `lib/engine/langgraph/prompts/l3sf-verify.md` carries `## Preconditions`, `## Output contract` (VerificationAnalysis envelope + JSON example with criterion `status` field), `## Reference` (pointers: `GLOSSARY.md`, `lib/verify-analysis.ts`), `## Boundary with Review`. **No** `## Standalone contract` section.
- [x] `skills/l3sf-verify/SKILL.md` is deleted from the tracked tree.
- [x] `skills/l3sf-verify/schemas.ts` stale sibling/pointer comment is updated.
- [x] `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array — the `l3sf-verify` entry points at the prompt file.
- [x] `tests/prompts/runtime-skills.test.ts` extends its assertion table to include `l3sf-verify.md`.
- [x] `node --test tests/prompts/runtime-skills.test.ts` is green locally.
- [x] `node --test tests/v1.3-glossary-cutover.test.ts` is green locally.
- [x] No change to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

## Audit

### Implement (2026-10-14)

Migrated `lib/engine/langgraph/prompts/l3sf-verify.md` to be the single source of truth for the verify role; deleted `skills/l3sf-verify/SKILL.md`. The prompt gained `## Preconditions` (off-engine precondition refusal naming `skill_run`; the verification verdict is bound to the audit-log stamp at T20), `## Output contract` (typed `VerificationAnalysis` envelope + JSON example with `result`-status derivation rules and the exact-commit pin for `commit_sha`), `## Reference` (pointers: `GLOSSARY.md`, `lib/verify-analysis.ts`, the envelope schema, the registry, the subgraph, `agents/l3sf-orchestrator.md`, `docs/spec.md` T20/T21/T23 semantics), and `## Boundary with Review` (verify exercises; review evaluates — T21/T23 routing based on product-vs-environment failure). **No** `## Standalone contract` section per the handoff carve-out.

Updated `skills/l3sf-verify/schemas.ts` to point at the prompt for the human-readable source of truth (the stale `// Sibling of SKILL.md` comment is gone; schemas unchanged). `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array entry for verify moves from `skills/l3sf-verify/SKILL.md` to `lib/engine/langgraph/prompts/l3sf-verify.md`.

Verified:
- `node --test tests/prompts/runtime-skills.test.ts` — verify row green; merge still fails (ticket 07).
- `node --test tests/v1.3-glossary-cutover.test.ts tests/triage-dev-skill.test.ts tests/skills/off-engine-guard.test.ts` — green.

No code changes to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

### Reconcile (2026-10-29)

Implemented. `skills/l3sf-verify/SKILL.md` was deleted and its role content merged into `lib/engine/langgraph/prompts/l3sf-verify.md`, which is now the single source of truth for the verify role. The runtime code (`schemas.ts`, `tools-bind.ts`) stayed. The tickets name files this consolidation itself removed (`lib/engine/langgraph/subgraphs/verify.ts`, `skills/l3sf-verify/SKILL.md`), which is why their artifacts no longer exist on disk.
