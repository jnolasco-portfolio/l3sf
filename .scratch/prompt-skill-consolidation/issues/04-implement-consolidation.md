# 04: Implement role — consolidate `skills/l3sf-implement/SKILL.md` into `lib/engine/langgraph/prompts/l3sf-implement.md`

**What to build:** Delete `skills/l3sf-implement/SKILL.md` and merge its SKILL-only role content into `lib/engine/langgraph/prompts/l3sf-implement.md`. Sections to append, in order: `## Preconditions` (implement is bound to `skill_run`); `## Tool allowlist` (or `## Preconditions`-equivalent if the existing prompt has no `## Preconditions` already — confirm and match the handoff's "engine-tool" vs "no-engine-tool" guidance); `## Output contract` (ImplementAnalysis envelope with T11/T12 discriminator, per `lib/implement-analysis.ts`); `## Reference` (pointers: `GLOSSARY.md`, `lib/implement-analysis.ts`, the per-ticket branch-parent rule from `docs/agents/issue-tracker.md`, the upstream `/implement`-vs-`l3sf-implement` vocabulary contrast). Implement does **not** need `## Standalone contract` because it is exclusively an in-process subgraph role (no off-engine tool surface); the handoff's "Standalone contract only for l3sf-research and l3sf-refine" carve-out applies. Runtime code (`skills/l3sf-implement/schemas.ts`, `skills/l3sf-implement/tools-bind.ts`) stays.

**Why now:** F1 of the consolidation handoff. First non-standalone-contract role — proves the merger works for prompts that have no off-engine degradation story.

**Source:** `.opencode/plan/handoff-prompt-skill-consolidation.md` (handoff, 2026-10-14)
**Research:** context7=0, web_search=0, anchors=`skills/l3sf-implement/SKILL.md` (file being deleted), `lib/engine/langgraph/prompts/l3sf-implement.md` (destination), `skills/l3sf-implement/schemas.ts` (runtime code, kept), `lib/implement-analysis.ts` (envelope schema), `docs/agents/issue-tracker.md` (branch-parent rule)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0028 (off-engine carve-out — no standalone contract section for implement)
**Blocked by:** 03

Status: done

- [x] `lib/engine/langgraph/prompts/l3sf-implement.md` carries `## Preconditions`, `## Output contract` (ImplementAnalysis envelope + JSON example), `## Reference` (pointers: `GLOSSARY.md`, `lib/implement-analysis.ts`, branch-parent rule, upstream-vs-L3SF `/implement` contrast). **No** `## Standalone contract` section — implement has no off-engine degradation story.
- [x] `skills/l3sf-implement/SKILL.md` is deleted from the tracked tree.
- [x] `skills/l3sf-implement/schemas.ts` stale sibling/pointer comment is updated.
- [x] `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array — the `l3sf-implement` entry points at the prompt file.
- [x] `tests/prompts/runtime-skills.test.ts` extends its assertion table to include `l3sf-implement.md`.
- [x] `node --test tests/prompts/runtime-skills.test.ts` is green locally.
- [x] `node --test tests/v1.3-glossary-cutover.test.ts` is green locally.
- [x] No change to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

## Audit

### Implement (2026-10-14)

Migrated `lib/engine/langgraph/prompts/l3sf-implement.md` to be the single source of truth for the implement role; deleted `skills/l3sf-implement/SKILL.md`. The prompt gained `## Preconditions` (off-engine precondition refusal naming `skill_run`; implement has no off-engine degradation story — commit is bound to the audit-log stamp), `## Output contract` (typed `ImplementAnalysis` envelope + JSON example with `commits[]` / `commit_sha` shape), `## Reference` (pointers: `GLOSSARY.md`, `lib/implement-analysis.ts`, the envelope schema, the registry, the subgraph, ADR-0004/0009/0026, the per-ticket branch-parent rule from `docs/agents/issue-tracker.md`), and `## Boundary with Refine` (the spec-version pin and the T12 scope-change path). **No** `## Standalone contract` section per the handoff carve-out — implement has no off-engine degradation story.

Updated `skills/l3sf-implement/schemas.ts` to point at the prompt for the human-readable source of truth (the stale `// Sibling of SKILL.md` comment is gone; schemas unchanged). `tests/v1.3-glossary-cutover.test.ts` line 52–59 `RUNTIME_SKILLS` array entry for implement moves from `skills/l3sf-implement/SKILL.md` to `lib/engine/langgraph/prompts/l3sf-implement.md`.

Verified:
- `node --test tests/prompts/runtime-skills.test.ts` — implement row green; remaining 3 fail (review/verify/merge for tickets 05–07).
- `node --test tests/v1.3-glossary-cutover.test.ts tests/triage-dev-skill.test.ts tests/skills/off-engine-guard.test.ts tests/skills/l3sf-implement/schemas.test.ts` — green.

No code changes to `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, or `lib/engine/verbs/opencode-skill-config.ts`.

### Reconcile (2026-10-29)

Implemented. `skills/l3sf-implement/SKILL.md` was deleted and its role content merged into `lib/engine/langgraph/prompts/l3sf-implement.md`, which is now the single source of truth for the implement role. The runtime code (`schemas.ts`, `tools-bind.ts`) stayed. The tickets name files this consolidation itself removed (`lib/engine/langgraph/subgraphs/implement.ts`, `skills/l3sf-implement/SKILL.md`), which is why their artifacts no longer exist on disk.
