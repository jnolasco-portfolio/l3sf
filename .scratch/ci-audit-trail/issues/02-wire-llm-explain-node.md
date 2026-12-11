# 02: Wire `l3sf-ci` audit-trail prompt into the CI subgraph — add `explain` node, register `ci` skill, extend envelope with `feedback`

**What to build:** Make `lib/engine/langgraph/prompts/l3sf-ci.md` (the prompt rewritten in ticket 01 of this feature) load-bearing. Today the prompt is dead documentation — the CI subgraph at `lib/engine/langgraph/subgraphs/ci.ts` is a fully deterministic three-node StateGraph (`run` → `classify` → `emit`) with no LLM call. Three coordinated edits:

1. **Register `ci` as a runtime skill.** Create `skills/l3sf-ci/schemas.ts` mirroring the sibling pattern at `skills/l3sf-triage/schemas.ts` (typed `CiInputSchema` / `CiOutputSchema`, `RoleTooling.tools` empty — `explain` does narration only, no workspace tools). Import `ciSkill` in `lib/engine/seams/skill-registry.ts`. Add `ci: "ci"` to `SKILL_ROLES` and `ci_analysis` to `ANALYSIS_SLOT` in `lib/engine/langgraph/skill-executors.ts` so the dispatch primitive's `skill_run` resolves `l3sf-ci` to the CI subgraph.

2. **Add an `explain` node after `emit` in the CI subgraph.** Four-node StateGraph: `run` → `classify` → `emit` → `explain`. The `explain` node reads `lib/engine/langgraph/prompts/l3sf-ci.md` via `parseRolePromptSections`, threads the `system` slot as `runTypedToolLoop`'s `instructions` and the just-emitted envelope's `ci_analysis` as `prompt`. The LLM produces a human-readable `reason` override (and optionally populates the new `feedback` block). The deterministic `result`, `failure_classification`, and `steps[]` are **authoritative** — the `explain` node cannot mutate them, only extend `reason`. The `explain` node's output replaces `ci_analysis.reason` on the envelope before returning. Audit actor stays `l3sf-orchestrator` per ADR-0008.

3. **Extend `lib/engine/envelope_impl/schemas.ts` with the optional `feedback` field (closes G5).** Mirrors the upstream `factory-ci-gate.md` `## Feedback` block. Shape: `{ instruction_clarity?, ambiguity?, workflow_friction?, tooling_friction?, what_went_well?, proposal? }`. Each field is a single short string (one line per upstream category). All fields optional; absent fields are omitted from the envelope, never empty. `lib/engine/envelope_impl/transformers.ts` is updated if the `feedback` block needs flattening for the audit-log row. The `explain` node populates `feedback` from the LLM response when the model emits it; absent fields are omitted.

**Why now:** The prompt rewrite in ticket 01 (`01-prompt-audit-trail-rewrite.md`) lands the audit-trail skeleton. Without this ticket the prompt stays dead — it earns load only via the `explain` node. ADR-0023 records the Engine-as-agent shape for the deterministic verdict; this ticket does not change that — the Engine still produces `result` / `failure_classification` / `steps[]`. The LLM is a narration layer that explains the verdict to humans reading the audit trail, not a second opinion in the gate. G5 (no feedback channel) is a known gap ADR-0025 calls out as a precondition for auto-merge; this ticket closes it.

**Source:** conversation 2026-10-15 (writing-for-agents review of `lib/engine/langgraph/prompts/l3sf-ci.md`); ticket 01 of this feature (`01-prompt-audit-trail-rewrite.md`)
**Research:** context7=0, web_search=0, anchors=`lib/engine/langgraph/prompts/l3sf-ci.md` (the prompt this ticket makes load-bearing), `lib/engine/langgraph/subgraphs/ci.ts` (3-node graph → 4-node), `lib/engine/envelope_impl/schemas.ts` (envelope schema site), `lib/engine/seams/skill-registry.ts` (skill registry), `lib/engine/langgraph/skill-executors.ts` (executor wiring), `skills/l3sf-triage/schemas.ts` (sibling pattern for the new ciSkill), `lib/ci-classification.ts` (`CiAnalysisSchema` — the output the explain node extends), `lib/engine/langgraph/role-prompt-sections.ts` (section parser the explain node uses)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0008 (envelope shape; `kind: "ci"`; `l3sf-orchestrator` audit actor — unchanged), ADR-0023 (Engine-as-agent shape; the LLM is narration, not second opinion), ADR-0025 (G5 feedback gap — closed by this ticket)
**Blocked by:** 01 (the prompt rewrite must land first; this ticket makes it load-bearing)

Status: wontfix

- [x] AC1: `skills/l3sf-ci/schemas.ts` exists. Mirrors the sibling pattern: typed `CiInputSchema` (`ticket_id`, `commit_sha`, `steps[]` with `{ name, command, kind }`, optional `cwd`), typed `CiOutputSchema = CiAnalysisSchema`, empty `RoleTooling.tools` (explain is narration; no workspace tools). `ciSkill` is exported via `makeSkill` with `execute: stubExecute("ci")`.
- [x] AC2: `lib/engine/seams/skill-registry.ts` imports `ciSkill` from `skills/l3sf-ci/schemas.ts`. `ci` is registered with the other six runtime skills.
- [x] AC3: `lib/engine/langgraph/skill-executors.ts` adds `ci: "ci"` to `SKILL_ROLES` and `ci_analysis` to `ANALYSIS_SLOT`. The dispatch primitive's `skill_run { name: "ci", ... }` resolves to the CI subgraph.
- [x] AC4: `lib/engine/langgraph/subgraphs/ci.ts` is a four-node StateGraph: `run` → `classify` → `emit` → `explain`. The graph compiles with the existing `checkpointer` support. `explainNode` reads the prompt via `parseRolePromptSections`, threads the system slot to `runTypedToolLoop`, and produces a typed response that overrides `ci_analysis.reason` only.
- [x] AC5: `explainNode` does not mutate `ci_analysis.result`, `ci_analysis.failure_classification`, or `ci_analysis.steps`. Those fields are written by `classifyNode` / `emitNode` and stay authoritative. The Orchestrator's step-9f guard continues to use the deterministic `failure_classification` to choose T13 / T14 / T16.
- [x] AC6: `lib/engine/envelope_impl/schemas.ts` extends the envelope with an optional `feedback` field. Shape: `{ instruction_clarity?: string, ambiguity?: string, workflow_friction?: string, tooling_friction?: string, what_went_well?: string, proposal?: string }`. All fields optional, all single-line strings, all omittable. The `FlattenedEnvelope` projection in `envelope_impl/transformers.ts` flattens the `feedback` block when present.
- [x] AC7: `explainNode` populates `feedback` from the LLM response when the model emits it. Absent fields are omitted from the envelope, never written as empty strings.
- [x] AC8: Audit actor stays `l3sf-orchestrator` per ADR-0008. `explainNode` does not change the `agent` field on the envelope. The T13 / T14 / T16 audit-log stamp is bound to the deterministic verdict, not the LLM narration.
- [x] AC9: Test in `tests/engine/langgraph/ci-subgraph.test.ts` covers the four-node graph: a passing recipe lands at T13 with `reason` overridden by the stub LLM; a failing `static-analysis` step lands at T14 with `result` / `failure_classification` / `steps[]` preserved exactly as `classifyNode` produced them.
- [x] AC10: Test in `tests/engine/envelope.test.ts` covers the new `feedback` schema: (a) absent `feedback` is valid (omittable), (b) partial `feedback` (one field set, others omitted) is valid, (c) full `feedback` (all six fields set) is valid, (d) empty-string fields are rejected (omit, don't write ""), (e) `FlattenedEnvelope` carries the `feedback` block when present.
- [x] AC11: Test in `tests/engine/seams/skill-registry.test.ts` covers the new `ci` registration: `loadSkill("ci")` resolves; `loadSkill` throws `SkillNotFoundError` for an unregistered name (regression pin).
- [x] AC12: Test in `tests/engine/langgraph/skill-executors.test.ts` covers the new `ci` entry: `executorFor("ci")` returns a function that calls the CI subgraph; `ANALYSIS_SLOT["ci"]` returns `"ci_analysis"`.
- [x] AC13: `node --test tests/agent-frontmatter-audit.test.ts` — 18/18 green. The prompt rewrite (ticket 01 of this feature) preserved discipline rules (tickets 22/23/24/25).
- [x] AC14: `node --test tests/engine/langgraph/ci-subgraph.test.ts` — green; covers the four-node graph.
- [x] AC15: `node --test tests/engine/envelope.test.ts` — green; covers the new `feedback` schema.
- [x] AC16: `node --test tests/engine/seams/skill-registry.test.ts tests/engine/langgraph/skill-executors.test.ts` — green.
- [x] AC17: One implement commit, conventional-commits format, naming the ticket. Stage: `skills/l3sf-ci/schemas.ts` (new), `lib/engine/seams/skill-registry.ts`, `lib/engine/langgraph/skill-executors.ts`, `lib/engine/langgraph/subgraphs/ci.ts`, `lib/engine/envelope_impl/schemas.ts`, `lib/engine/envelope_impl/transformers.ts` (if `feedback` flattening is added), `tests/engine/langgraph/ci-subgraph.test.ts`, `tests/engine/envelope.test.ts`, `tests/engine/seams/skill-registry.test.ts`, `tests/engine/langgraph/skill-executors.test.ts`. **No** change to `lib/engine/langgraph/prompts/l3sf-ci.md` (already landed in ticket 01 of this feature).
- [x] AC18: `ImplementAnalysis` envelope populated with `commits[]` carrying `commit_sha` and `files_touched`. `proposed_state: "ready-for-ci"` (T11). `scope_change: false`. `agent_result.status: "succeeded"`. `evidence_refs[]` references `commit-<sha>`.
- [x] AC19: No change to `agents/l3sf-ci.md` role card (the prompt this ticket makes load-bearing is the doc-only source of truth; the role card's `## Pointer` already names the prompt as the audit-trail home).
- [x] AC20: No change to `lib/ci-runner.ts`, `lib/ci-classification.ts`, or the deterministic `run` / `classify` / `emit` nodes' behavior. The Engine-as-agent shape (ADR-0023) is preserved.

## Comments

### Triage Notes (2026-10-15)

**Outcome:** `ready-for-agent`

**Classification:**
- Work type: `feature`
- Urgency: `low` (no behavior change to the deterministic gate; the LLM is a narration layer)
- Impact: `medium` (the prompt becomes load-bearing; the envelope schema gains `feedback`; closes G5)
- Dependencies: ticket 01 of this feature (`01-prompt-audit-trail-rewrite.md`) — the prompt rewrite must land first
- Risks: AC4 / AC5 are the meaty invariants — the LLM must not mutate the deterministic verdict. Mitigated by AC9 test asserting preservation.
## Audit

### Reconcile (2026-10-29)

Implemented, then deliberately removed. The `explain` node landed in `d4d6f43` (with the optional `feedback` envelope field), but it read a model the dispatch primitive never passed it, so it never ran in production. `.scratch/corridor-2026-10-22/issues/32-the-native-role-loop-is-deleted.md` item 6 removed it as part of deleting the native role loop; `lib/engine/langgraph/subgraphs/ci.ts` records the removal in its header comment. The CI subgraph stays deterministic (`run` -> `classify` -> `emit`). No further work is owed on this ticket.
