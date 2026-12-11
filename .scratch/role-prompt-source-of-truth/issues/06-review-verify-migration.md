# 06: Review and Verify roles — relocate `TOOL_LOOP_PROMPT` and drop the inlined envelope JSON

**What to build:** Two antipatterns in `lib/engine/langgraph/subgraphs/review.ts:36-63` and `lib/engine/langgraph/subgraphs/verify.ts:36-65`. Both constants inlined: (a) a procedure + CRITICAL-rule block, and (b) a hardcoded JSON envelope template (12-line JSON for review, 13-line JSON for verify) that re-states the schema with placeholder values.

Move the procedure + CRITICAL rules to a `## Phase-1 user prompt` section in each role's .md (`lib/engine/langgraph/prompts/l3sf-review.md`, `lib/engine/langgraph/prompts/l3sf-verify.md`). Drop the inlined JSON template entirely — the schema in `RoleEnvelopeSchema["review"]` / `RoleEnvelopeSchema["verify"]` is the binding shape, and the existing `tests/engine/langgraph/{review,verify}.test.ts` assertions cover what each subgraph emits.

Modify both subgraphs to parse `state.prompt` and thread `system`/`user` through `runTypedToolLoop`, with the same fallback rule (no user section → `sections.system` for `prompt`).

**Why now:** F1 from the antipattern review (D3-O3-B). Review and verify share the same migration shape so they bundle into one ticket, mirroring the existing `tests/engine/langgraph/{review,verify}.test.ts` symmetry.

**Source:** conversation 2026-10-14 (prompt-source-of-truth plan, D3 O3-B)
**Research:** context7=0, web_search=0, anchors=lib/engine/langgraph/subgraphs/{review,verify}.ts (antipattern sites), lib/engine/langgraph/prompts/l3sf-{review,verify}.md (target files), lib/envelope.ts (`RoleEnvelopeSchema["review"]`, `RoleEnvelopeSchema["verify"]` — the schema-binding shapes), tests/engine/langgraph/{review,verify}.test.ts (post-migration contract regression coverage)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0011, ADR-0026
**Blocked by:** 02 (parser), 03 (heading-level rename), 05 (placeholder audit allowlist — these prompts introduce no new placeholders)

**Status:** done

- [x] `lib/engine/langgraph/prompts/l3sf-review.md` carries a `## Phase-1 user prompt` section whose body matches the procedure + CRITICAL rule portion of the current `TOOL_LOOP_PROMPT`. The inlined JSON envelope template at lines 51–63 is dropped.
- [x] `lib/engine/langgraph/prompts/l3sf-verify.md` carries a `## Phase-1 user prompt` section whose body matches the procedure + CRITICAL rule portion of the current `TOOL_LOOP_PROMPT`. The inlined JSON envelope template at lines 53–65 is dropped.
- [x] `subgraphs/review.ts` no longer declares `TOOL_LOOP_PROMPT`; the procedure sits in the .md section.
- [x] `subgraphs/verify.ts` no longer declares `TOOL_LOOP_PROMPT`; the procedure sits in the .md section.
- [x] Both subgraphs call `parseRolePromptSections(state.prompt)` and thread `system` / `user` (with the standard `user ?? system` fallback for legacy fixtures).
- [x] `tests/agent-frontmatter-audit.test.ts` — the ticket-02 audit assertion passes for `l3sf-review.md` and `l3sf-verify.md` (i.e., all five roles now green; ticket 02's audit becomes fully green).
- [x] `tests/engine/langgraph/review.test.ts` — same pass count as before.
- [x] `tests/engine/langgraph/verify.test.ts` — same pass count as before.
- [x] No change to `lib/envelope.ts` (schema is the binding shape); no change to `lib/review-analysis.ts` or `lib/verify-analysis.ts`.

## Audit

### Implement (2026-10-14)

Migrated both subgraphs to use the section parser:

- `lib/engine/langgraph/subgraphs/review.ts`: removed `TOOL_LOOP_PROMPT` (lines 36–63). The procedure + CRITICAL rule portion moved to `## Phase-1 user prompt` in `lib/engine/langgraph/prompts/l3sf-review.md`. The 12-line inlined JSON envelope template was dropped (D3-O3-B): `RoleEnvelopeSchema["review"]` is the binding shape.

- `lib/engine/langgraph/subgraphs/verify.ts`: removed `TOOL_LOOP_PROMPT` (lines 36–65). Same migration. 13-line inlined JSON template dropped.

Both subgraphs now call `parseRolePromptSections(state.prompt)` and thread `system` / `user` (with the standard `user ?? system` fallback) to `runTypedToolLoop`.

Verified:
- `tests/engine/langgraph/review.test.ts` — 9/9 green.
- `tests/engine/langgraph/verify.test.ts` — 8/8 green.
- `tests/agent-frontmatter-audit.test.ts` — 12/12 green (the ticket-02 audit assertion is now green for all five migrated roles; the only previously-failing roles were review/verify, both land in this ticket).
- `tests/engine/langgraph/*.test.ts` (all 18) — clean.

No changes outside the listed files.

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `39fac66` (refactor(langgraph): relocate review+verify toolLoop prompts to .md (ticket 06)). The acceptance criteria were verified against the current tree.
