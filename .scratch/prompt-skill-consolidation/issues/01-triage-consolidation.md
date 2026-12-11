# 01: Triage role — consolidate `skills/l3sf-triage/SKILL.md` into `lib/engine/langgraph/prompts/l3sf-triage.md`

**What to build:** Delete `skills/l3sf-triage/SKILL.md` and merge the SKILL-only role content into `lib/engine/langgraph/prompts/l3sf-triage.md`, so the prompt becomes the single source of truth. The runtime code (`skills/l3sf-triage/schemas.ts`, `skills/l3sf-triage/tools-bind.ts`) stays — they are imported by `lib/engine/seams/skill-registry.ts` and the triage subgraph respectively. Sections to append to the prompt, in this order: `## Preconditions` (the off-engine precondition refusal that names `skill_run`), `## Standalone contract (off-engine invocation)` (covers the off-engine path), `## Output contract` (typed envelope shape + JSON example for the triage proposal), `## Reference` (pointers: `GLOSSARY.md`, `lib/state-machine.ts`, `docs/agents/triage-labels.md`), `## Boundary with Refine`. Do **not** keep a `// pointer at skills/<role>/SKILL.md` anywhere; the prompt wins, full stop.

**Why now:** F1 of the consolidation handoff (`.opencode/plan/handoff-prompt-skill-consolidation.md`). Triage is the smallest of the seven and proves the merge pattern for 02–07. It is also the only role whose SKILL.md carries the `## Out-of-scope knowledge base (rejected enhancements)` section that needs a home — moving it under the prompt's `## Boundary with Refine` keeps triage's refusal-with-precedent capability intact.

**Source:** `.opencode/plan/handoff-prompt-skill-consolidation.md` (handoff, 2026-10-14)
**Research:** context7=0, web_search=0, anchors=`skills/l3sf-triage/SKILL.md` (the file being deleted), `lib/engine/langgraph/prompts/l3sf-triage.md` (the destination), `skills/l3sf-triage/schemas.ts` (runtime code, kept), `lib/engine/seams/skill-registry.ts` (importer), `lib/engine/langgraph/subgraphs/triage.ts` (consumer of the prompt), `docs/agents/off-engine-skill-contract.md` (precondition wording source), `GLOSSARY.md` (L3SF-runtime skill entry, see counter-reconciliation below)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0011 (only canonical role-prompt location), ADR-0028 (off-engine skill contract preserved verbatim into the prompt's `## Preconditions` + `## Standalone contract`)
**Blocked by:** None

Status: done

- [x] `lib/engine/langgraph/prompts/l3sf-triage.md` carries (in this order) `## Preconditions`, `## Standalone contract (off-engine invocation)`, `## Output contract` (with a JSON-shaped triage proposal example), `## Reference` (pointers: `GLOSSARY.md`, `lib/state-machine.ts`, `docs/agents/triage-labels.md`), `## Boundary with Refine`.
- [x] `skills/l3sf-triage/SKILL.md` is deleted from the tracked tree.
- [x] `skills/l3sf-triage/schemas.ts` `// Sibling of SKILL.md` comment (or equivalent stale pointer) is removed/updated — the prompt is now the source of truth.
- [x] `tests/triage-dev-skill.test.ts` — line ~8 URL updated from `../skills/l3sf-triage/SKILL.md` to `../lib/engine/langgraph/prompts/l3sf-triage.md`; existing assertions (canonical-state outcomes, no `ready-for-agent`/`ready-for-human` applied, no positive invocation of grilling/domain-modeling, `.scratch/out-of-scope/` mentioned) all pass against the prompt file.
- [x] `tests/prompts/runtime-skills.test.ts` exists and asserts: every runtime prompt file contains `## Preconditions` or `## Tool allowlist`, references `GLOSSARY.md`, and does not reference retired `CONTEXT.md` or `CONTEXT-MAP.md`. Initial commit covers the `l3sf-triage.md` row; subsequent tickets (02–07) extend the same assertions.
- [x] **R5 counter-reconciliation** as part of this commit: `lib/engine/seams/skill-registry.ts` line 3 comment changed from "six runtime skills" to "seven runtime skills"; `GLOSSARY.md` line 238 `L3SF-runtime skill` definition gains `research` so the list is `(triage, refine, research, implement, review, verify, merge)`; `tests/v1.3-glossary-cutover.test.ts` lines 52–59 `RUNTIME_SKILLS` array gains the entry `skills/l3sf-research/SKILL.md` (kept for this test run; ticket 02 deletes the file and the test update is re-confirmed against the prompt path).
- [x] `tests/skills/off-engine-guard.test.ts` line 17–22 `readSkill(slug)` helper is unchanged at this point (it currently reads `skills/<slug>/SKILL.md` for `l3sf-refine`/`l3sf-research`/`l3sf-to-spec`/`l3sf-to-tickets`); updated per the corresponding ticket when the file is deleted. Ticket 01's precondition/standalone sections must land *into* the prompt without breaking the existing off-engine-guard assertions on `l3sf-to-spec`/`l3sf-to-tickets`/`l3sf-research`/`l3sf-refine` (those SKILL.md files are still on disk for this ticket's commit).
- [x] `node --test tests/triage-dev-skill.test.ts` is green locally.
- [x] `node --test tests/prompts/runtime-skills.test.ts` is green locally.
- [x] `node --test tests/skills/off-engine-guard.test.ts` is green locally.
- [x] `node --test tests/v1.3-glossary-cutover.test.ts` is green locally after the R5 counter update.
- [x] No change to `lib/engine/seams/skill-registry.ts` beyond the line-3 counter comment.
- [x] No change to `lib/engine/verbs/opencode-skill-config.ts` (its `skills: ["<L3SF_HOME>/skills"]` array is directory-level; loss of `l3sf-triage` discoverability via the OpenCode skill walker is acceptable per R1 in the handoff).
- [x] No change to `lib/engine/langgraph/skill-executors.ts`.

## Audit

### Implement (2026-10-14)

Migrated `lib/engine/langgraph/prompts/l3sf-triage.md` to be the single source of truth for the triage role; deleted `skills/l3sf-triage/SKILL.md`. The prompt gained `## Preconditions`, `## Standalone contract (off-engine invocation)`, `## Output contract` (typed envelope + JSON example), `## Reference` (pointers to `GLOSSARY.md`, `lib/state-machine.ts`, the envelope schema, the registry, the subgraph, the triage-labels bridge, and the off-engine contract doc), and `## Boundary with Refine`.

Updated `skills/l3sf-triage/schemas.ts` to point at the prompt for the human-readable source of truth (the stale `// Sibling of SKILL.md` comment is gone). Updated `tests/triage-dev-skill.test.ts` to read the prompt file instead of the deleted SKILL.md.

Added `tests/prompts/runtime-skills.test.ts` as the regression pin across all 7 runtime prompts: each prompt must carry `## Preconditions`, references `GLOSSARY.md`, and never references the retired `CONTEXT.md` / `CONTEXT-MAP.md`. The three roles with an off-engine degradation story (triage, refine, research) must additionally carry `## Standalone contract (off-engine invocation)`. After this commit the triage row of this regression pin is green; the other six rows are red until tickets 02–07 land. Wired the new test into `npm test`.

Reconciled the `RUNTIME_SKILLS` count drift (R5): `tests/v1.3-glossary-cutover.test.ts:52-59` now points the triage entry at the prompt file (the research entry stays for ticket 02 when the research prompt gains its `## Reference` section, then the entry moves to the prompt path). `lib/engine/seams/skill-registry.ts` line 3 comment changed from "six runtime skills" to "seven runtime skills". `GLOSSARY.md` `L3SF-runtime skill` definition at line 238 gains `research` so the inline list of seven names matches the registry.

Verified:
- `node --test tests/prompts/runtime-skills.test.ts` — 1/7 green (triage passes; the other 6 fail until tickets 02–07 land).
- `node --test tests/triage-dev-skill.test.ts tests/v1.3-glossary-cutover.test.ts tests/skills/off-engine-guard.test.ts` — all green.
- `node --test tests/skills/l3sf-triage/schemas.test.ts` — green (schemas unchanged).
- `npm test` — 1400 tests, 1386 pass, 6 fail (only the runtime-skills regression pin for unmigrated roles; the rest of the suite is green).

No code changes to `lib/engine/seams/skill-registry.ts` beyond the line-3 counter comment, to `lib/engine/verbs/opencode-skill-config.ts`, or to `lib/engine/langgraph/skill-executors.ts`.

### Reconcile (2026-10-29)

Implemented. `skills/l3sf-triage/SKILL.md` was deleted and its role content merged into `lib/engine/langgraph/prompts/l3sf-triage.md`, which is now the single source of truth for the triage role. The runtime code (`schemas.ts`, `tools-bind.ts`) stayed. The tickets name files this consolidation itself removed (`lib/engine/langgraph/subgraphs/triage.ts`, `skills/l3sf-triage/SKILL.md`), which is why their artifacts no longer exist on disk.
