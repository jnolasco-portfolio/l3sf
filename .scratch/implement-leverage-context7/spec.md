---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Implement Sub-agent must leverage refined `context7_id` / `surface` bindings

## Problem Statement

`l3sf-refine` calls `l3sf-research` (ADR-0017) which calls `context7_query` for every library in `## External Dependencies` and writes the resolved `name@version (context7_id)` bindings plus a one-line `surface` hint back into spec.md. After the human approval gate (T08) the ticket reaches `ready-to-implement` carrying the same bindings in the preamble `**Resolved Libraries:**` line and a `**Research:** context7=N queries, web_search=N queries, anchors=N` provenance stamp.

The implement Sub-agent (`lib/engine/langgraph/prompts/l3sf-implement.md`) reads spec.md but has no discipline for consuming those bindings. The prompt says nothing about the preamble's `**Resolved Libraries:**` / `**Research:**` fields, says nothing about treating `name@version (context7_id)` as the canonical library binding, and does not reference the `surface` hint that research resolved. In practice the agent re-discovers the library surface from `node_modules` or the package's installed types and ignores the refined bindings entirely. The research phase becomes dead weight at implementation time.

The same gap also creates a silent failure mode: when the refined binding says `surface: "useQuery, useMutation"` but the installed version exposes a different API, the agent has no explicit T12 trigger to surface the contradiction. The current T12 wording (line 36) lists three triggers — required system outside the spec, dependency violates an ADR, infrastructure unspecified — and a library surface mismatch fits none of them. The agent either (a) proceeds with broken behavior and lets CI catch it, (b) silently swaps libraries and widens scope, or (c) emits an empty `scope_change_reason` and the orchestrator refuses.

## Proposed Solution

Three coordinated edits to `lib/engine/langgraph/prompts/l3sf-implement.md` plus three discipline tests in `tests/agent-frontmatter-audit.test.ts`:

1. **Inputs section** — name the preamble fields `**Resolved Libraries:**` and `**Research:**` as context the agent must read alongside the ticket body, audit tail, and spec.md.
2. **New `## Library grounding (write_todo workflow)` section** — insert between **Procedure** and **TDD rules**. Instructs the agent to enumerate each resolved library as a `write_todo` item, consume the spec.md `surface` hint per library, and only then proceed to the red-green cycle. Mirrors the triage prompt's `## Tracking your run with write_todo` pattern at `lib/engine/langgraph/prompts/l3sf-triage.md:35-37`. The `## Library grounding` section sits BEFORE the TDD cycle so a resolved library is grounded before any code edit; TDD is the cycle that follows.
3. **T12 block fourth trigger** — add **Library surface contradiction** as an explicit T12 trigger with a concrete `scope_change_reason` template (`<symbol> expected per spec; <name>@<version> exposes <actual-symbol-set>`).
4. **Reference section** — add pointers to `ADR-0017-research-phase-sub-skill.md` and `GLOSSARY.md` `Resolved libraries` + `Research provenance` entries.

Three discipline tests in `tests/agent-frontmatter-audit.test.ts` pin the new prompt content. Pattern mirrors the existing tests at lines 82–103, 105–139, 158–189 (ticket 22/23/25 discipline).

No change to `skills/l3sf-implement/schemas.ts` `RoleTooling.tools` — `context7_query` is NOT bound for implement in this ticket. The agent reads the surface hint from spec.md (which research wrote); it does not re-query context7 at implementation time. A future ticket (Option B from the plan) can add the tool if QA shows surface drift.

## Out of Scope

- Adding `context7_query` to implement's `RoleTooling.tools` (Option B). Tracked separately if QA shows drift between refined bindings and installed packages.
- ADR amendment. No contract change between roles; the references to ADR-0017 and ADR-0019 already in the prompt are sufficient.
- New schema fields. No change to `ImplementAnalysisSchema` or `ExternalDependencySchema`.
- Change to `dispatch.ts` `renderPromptArgs`. The implement agent reads the ticket body directly; the dispatcher does not need to surface preamble fields.
- Change to refine or research. The research output shape is correct; the gap is on the implement consumer side.
- New `**Resolved Libraries:**` parsing helper on the implement side. The prompt tells the agent to read the lines; no parsed value is consumed downstream.

## User Stories

- **Implement Sub-agent (engine path):** consumes the refined library bindings as a precondition to any code edit. Enumerates them via `write_todo` so each binding is an observable step. Records surface contradictions in `known_limitations` and stops at T12.
- **Review Sub-agent (engine path):** sees `known_limitations` entries naming surface contradictions and the `**Research:**` provenance from the audit log; can independently verify the binding was consumed.
- **Human gate (T08, T24/T25):** gets a clean T12 `scope_change_reason` when research surface contradicts the AC, instead of an empty analysis or a silent widening.

## Functional Requirements

- **FR-1:** `lib/engine/langgraph/prompts/l3sf-implement.md` Inputs section names `**Resolved Libraries:**` and `**Research:**` preamble fields as required context, alongside `ticket_path`, `feature_slug`, and the current canonical state.
- **FR-2:** `lib/engine/langgraph/prompts/l3sf-implement.md` has a new `## Library grounding (write_todo workflow)` section between **Procedure** and **TDD rules**, containing: (a) the word `write_todo`, (b) the term `surface`, (c) instructions to enumerate each resolved library as a `write_todo` item, (d) the precondition framing ("even on small tickets").
- **FR-3:** `lib/engine/langgraph/prompts/l3sf-implement.md` Scope change block lists **Library surface contradiction** as the fourth trigger, with a concrete `scope_change_reason` template naming the symbol/spec/package divergence.
- **FR-4:** `lib/engine/langgraph/prompts/l3sf-implement.md` Reference section adds pointers to `docs/adr/0017-research-phase-sub-skill.md`, the `Resolved libraries` glossary entry, and the `Research provenance` glossary entry.
- **FR-5:** `tests/agent-frontmatter-audit.test.ts` contains three new `test()` blocks, one per FR-1, FR-2, and FR-3, asserting the prompt body matches the FR's required content.

## Non-Functional Requirements

- **NFR-1:** `skills/l3sf-implement/schemas.ts` `RoleTooling.tools` does NOT include `context7_query`. Regression pin — the l3sf-research sub-skill owns context7 at this phase; implement reads what research wrote.
- **NFR-2:** No change to `lib/engine/verbs/dispatch.ts` `renderPromptArgs`.
- **NFR-3:** No change to `lib/engine/envelope_impl/schemas.ts` `ImplementAnalysisSchema` or `ResearchArtifactSchema.ExternalDependencySchema`.
- **NFR-4:** This implement commit also lands `.scratch/<feature>/spec.md` (the durable spec this commit implements) and the ticket body at `.scratch/<feature>/issues/<NN>-<slug>.md` (initial state + this commit's `## Audit` appendix). Per ADR-0004 + the `.scratch/role-prompt-source-of-truth/` convention: spec.md is tracked; runtime lock/tmp files under `.scratch/**` are gitignored; one commit per ticket. Scope = `lib/engine/langgraph/prompts/l3sf-implement.md` + `tests/agent-frontmatter-audit.test.ts` + the durable spec + the ticket body.

## Testing Strategy

- **Discipline tests** in `tests/agent-frontmatter-audit.test.ts` — pattern from tickets 22/23/25. Three new `test()` blocks assert the prompt body matches FR-1, FR-2, FR-3. These tests fail before the prompt edit and pass after.
- **Regression:** existing implement subgraph tests (`tests/engine/langgraph/implement.test.ts`) must pass with the same count. The prompt edit is content-only; the envelope schema, the typed-tool-loop wiring, and the subgraph nodes are untouched.
- **NFR-1 pin:** a fourth test asserts `skills/l3sf-implement/schemas.ts` `RoleTooling.tools` does not include `context7_query`. Future Option B ticket flips this test from green to red and adds the tool.
- **Verification:** `node --test tests/agent-frontmatter-audit.test.ts` and `node --test tests/engine/langgraph/implement.test.ts` both green before the implement commit lands.

## Testable Acceptance Criteria

- [ ] AC1 _(lifted)_: `lib/engine/langgraph/prompts/l3sf-implement.md` Inputs section names both `**Resolved Libraries:**` and `**Research:**` as preamble fields the implement agent reads.
- [ ] AC2 _(lifted)_: `lib/engine/langgraph/prompts/l3sf-implement.md` has a section heading exactly `## Library grounding (write_todo workflow)`. The section body contains the literal token `write_todo` at least once and the literal token `surface` at least once.
- [ ] AC3 _(lifted)_: `lib/engine/langgraph/prompts/l3sf-implement.md` Scope change block mentions `library surface contradiction` (case-insensitive) and the phrase `<name>@<version>`.
- [ ] AC4 _(lifted)_: `lib/engine/langgraph/prompts/l3sf-implement.md` Reference section mentions `0017-research-phase-sub-skill.md` and `Resolved libraries`.
- [ ] AC5 _(lifted)_: `tests/agent-frontmatter-audit.test.ts` contains one new `test()` block for AC1, one for AC2, and one for AC3. Each test reads `l3sf-implement.md` and asserts the AC's required content.
- [ ] AC6 _(lifted)_: `tests/agent-frontmatter-audit.test.ts` contains one new `test()` block that reads `skills/l3sf-implement/schemas.ts` and asserts `RoleTooling.tools` does NOT include `context7_query` (NFR-1 regression pin).
- [ ] AC7 _(refined)_: `node --test tests/agent-frontmatter-audit.test.ts` is green locally before the implement commit lands.
- [ ] AC8 _(refined)_: `node --test tests/engine/langgraph/implement.test.ts` is green with the same pass count as before (no behavior regression in the subgraph).
- [ ] AC9 _(lifted)_: One commit, conventional-commits format, naming the ticket. Commit SHA captured per `lib/implement-analysis.ts` `ImplementAnalysisSchema`. Stage source/config/tests + the durable `.scratch/<feature>/spec.md` + the ticket body at `.scratch/<feature>/issues/<NN>-<slug>.md` (initial state + this commit's `## Audit` appendix). Never stage `.scratch/**` lock/tmp files, build artifacts, or secrets.
- [ ] AC10 _(lifted)_: `ImplementAnalysis` envelope populated with `commits[]` carrying `commit_sha` and `files_touched` (the prompt file and the test file). `proposed_state: "ready-for-ci"` (T11). `scope_change: false`. `agent_result.status: "succeeded"`. `evidence_refs[]` references `commit-<sha>`.

## Edge Cases

- **Empty `## External Dependencies` section** — no resolved libraries. The agent records a single `consume-library-grounding` write_todo item, completes it immediately, and proceeds.
- **Ticket has `**Resolved Libraries:**` but no `## External Dependencies`** — rare; off-engine spec or post-research re-render race. Agent prefers the preamble list (cap 5 entries) per the design, but spec.md is canonical if both surfaces disagree.
- **Ticket has `**Resolved Libraries:**` AND `## External Dependencies`** — the two surfaces mirror each other. Agent prefers spec.md (canonical). The preamble field is a render of spec.md.
- **`context7_id` present, `surface` null** — research returned the library but no surface hint. Agent falls back to reading `node_modules/<name>/` types and records `known_limitations: "<name>@<version> surface unverified by research; derived from <path>"`. AC remains implementable; only API discovery is ungrounded.
- **`context7_id` null in spec.md** — research failed for this library. Agent does API discovery from installed types, records `known_limitations: "<name>@<version> context7 returned null at research time; API surface derived from <path>"`. AC remains implementable.
- **`surface` contradicts AC** — agent records the divergence in `known_limitations` and stops at T12 per FR-3 fourth trigger. Does NOT silently substitute a different library.

## Error-Handling Requirements

- **`context7_id` null + symbol cannot be located in installed types** — agent stops at T12 with `scope_change_reason: "library surface unavailable: <name>@<version> context7 returned null at research time and symbol <X> not found in installed types at <path>"`. Falls under FR-3 fourth trigger.
- **Missing `## External Dependencies` section entirely** — single `consume-library-grounding` write_todo item, completed immediately. No library grounding required.
- **`write_todo` tool absent** — off-engine branch. Implement does not bind `write_todo` for off-engine (per the role's existing tool allowlist). The prompt's new section still applies: the agent reads spec.md and consumes the surface hint, just without the todo-list tracking. Off-engine branch documents this in `known_limitations` ("off-engine: library grounding without write_todo").

## External Dependencies

None new. Reuses:

- `write_todo` tool — ADR-0019, already in implement's `RoleTooling.tools` (`skills/l3sf-implement/schemas.ts:46`).
- `ResearchArtifact.external_dependencies[]` — ADR-0017, populated by `l3sf-research` at T06. Already on disk in spec.md `## External Dependencies` and mirrored to the ticket preamble's `**Resolved Libraries:**` field.
- `TodoStore` seam — already wired by `resolveDispatchSurface` in `lib/engine/dispatch.ts:418` (fresh per-dispatch, in-memory).

## Codebase Anchors

- `lib/engine/langgraph/prompts/l3sf-implement.md:13-17` — Inputs section, edit target for FR-1.
- `lib/engine/langgraph/prompts/l3sf-implement.md:19-25` — Procedure section, edit target for FR-2 (`## Library grounding` insertion point).
- `lib/engine/langgraph/prompts/l3sf-implement.md:34-36` — Scope change block, edit target for FR-3 (fourth trigger).
- `lib/engine/langgraph/prompts/l3sf-implement.md:119-126` — Reference section, edit target for FR-4 (ADR-0017 + GLOSSARY bullets).
- `tests/agent-frontmatter-audit.test.ts` — add four new `test()` blocks for FR-1, FR-2, FR-3, and NFR-1.
- `lib/engine/langgraph/prompts/l3sf-triage.md:35-37` — pattern source for the `## Tracking your run with write_todo` section.

## Data and Migration Considerations

None. No on-disk format change. The ticket's preamble `**Resolved Libraries:**` field is already rendered by `computeResolvedLibrariesUpdate` at T06 (`lib/engine/verbs/dispatch.ts:928`). The implement agent reads the field via `read_file` on the ticket path — no schema migration.

## Security and Privacy Considerations

None new. The implement Sub-agent does not gain any new tool. It reads what refine wrote and what the dispatcher's `renderPromptArgs` already includes. No network surface added (no `context7_query` bound per NFR-1).

## Observability Requirements

The `write_todo` calls are visible in the existing `TodoStore` seam (`lib/engine/seams/todo-store.ts`) and recorded in the run's checkpoint state. Downstream audit consumers can inspect the resolved libraries enumerated as `in_progress` items before any code edit, which makes the grounding observable to the Review Sub-agent and any human reviewer reading the run.

The `**Research:**` and `**Resolved Libraries:**` preamble fields are already mirrored to the ticket body by T06. After this ticket lands, the implement agent's `known_limitations` entries (`ImplementAnalysis.commits[].known_limitations`) name any surface contradictions or unverified bindings, joining the audit log on `commit_sha`.

## Rollback Considerations

Prompt-only change. Revert the single implement commit; no schema migration, no audit-trail rewrite, no `l3sf` CLI surface change. The discipline tests in `tests/agent-frontmatter-audit.test.ts` revert with the same commit.

If a future ticket ships Option B (`context7_query` bound to implement), the rollback consideration changes — the off-engine branch's precondition refusal must be added. Out of scope here.

## Applicable ADRs

- **ADR-0017** — research phase sub-skill. The `ResearchArtifact.external_dependencies[]` shape and the `name@version (context7_id)` binding format this ticket consumes. The `context7_id: null` fallback (research returns null when context7 has nothing) is the same fallback the implement agent inherits at API discovery time.
- **ADR-0019** — `write_todo` tracking. The mechanism that enforces the precondition. The single-`in_progress`-at-a-time rule from the tool description (`lib/engine/seams/tools.ts:222`) keeps the agent from racing through the resolved libraries.
- **ADR-0009** — single implementation commit (no change to the contract; this is one implement commit per ticket).
- **ADR-0004** — refine-and-implement contract (no change; refine still owns spec.md writes, implement still reads).
- **ADR-0011** — only canonical role-prompt location (no change; `lib/engine/langgraph/prompts/l3sf-implement.md` is the single source of truth).

## Open Questions

Resolved in this spec:

- **Q1** (was open in plan draft): Does the new `## Library grounding` section sit between **Procedure** and **TDD rules**, or replace step 2 of Procedure? Resolved: insert as a sibling section between Procedure and TDD rules. Grounding is a precondition; TDD is the cycle. Step 2 of Procedure remains the red-green cycle.
- **Q2** (was open in plan draft): Does the agent mark the resolved-library item as `complete` when the `surface` hint is absent (i.e., fall back to `node_modules` types), or block on a T12 in that case? Resolved: mark complete and record `known_limitations`. The AC is implementable; only the API discovery is ungrounded. T12 fires only on the surface-contradiction case (FR-3 fourth trigger), not on surface-absent.
- **Q3** (was open in plan draft): Ticket numbering — single ticket or split into prompt-edit / audit-tests? Resolved: single ticket `01-prompt-edit-and-audit-pin.md`. The audit tests are part of the prompt edit's discipline pin (tickets 22/23/25 pattern).

Open after this spec:

- **Q-future-1:** Should implement gain `context7_query` (Option B) once QA shows drift between refined bindings and installed packages? Track as a separate ticket after this one lands.
- **Q-future-2:** Should the `## Library grounding` section also enumerate `codebase_anchors[]` entries from the research artifact, or only `external_dependencies[]`? Recommendation: only `external_dependencies[]` for this ticket — anchors are repo paths the agent already discovers via `search_files`; adding them to the grounding workflow is a separate concern.