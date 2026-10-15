# 01: Implement Sub-agent must leverage refined `context7_id` / `surface` bindings — prompt edit + audit pin

**What to build:** Three coordinated edits to `lib/engine/langgraph/prompts/dsf-implement.md` plus three discipline tests in `tests/agent-frontmatter-audit.test.ts` that pin the new prompt content. (a) Inputs section names the preamble's `**Resolved Libraries:**` and `**Research:**` fields as context the agent must read. (b) New `## Library grounding (write_todo workflow)` section inserted between **Procedure** and **TDD rules** — instructs the agent to enumerate each resolved library as a `write_todo` item and consume the spec.md `surface` hint per library before any code edit. (c) Scope change block gains a fourth explicit T12 trigger — **Library surface contradiction** — with a concrete `scope_change_reason` template (`<symbol> expected per spec; <name>@<version> exposes <actual-symbol-set>`). (d) Reference section adds pointers to `docs/adr/0017-research-phase-sub-skill.md`, the `Resolved libraries` glossary entry, and the `Research provenance` glossary entry. Three new `test()` blocks in `tests/agent-frontmatter-audit.test.ts` assert the prompt body matches FR-1, FR-2, FR-3. One additional `test()` block pins `skills/dsf-implement/schemas.ts` `RoleTooling.tools` does NOT include `context7_query` (NFR-1 regression pin for the future Option B ticket). No change to `dispatch.ts` `renderPromptArgs`, `ImplementAnalysisSchema`, `ExternalDependencySchema`, the implement subgraph, or any other file. One implement commit. Scope = `lib/engine/langgraph/prompts/dsf-implement.md` + `tests/agent-frontmatter-audit.test.ts`.

**Why now:** `dsf-refine` resolves `name@version (context7_id)` bindings plus a one-line `surface` hint for every library in `## External Dependencies` via `dsf-research` (ADR-0017) and writes them into spec.md and the ticket preamble's `**Resolved Libraries:**` field at T06. The implement Sub-agent has no discipline for consuming those bindings — the prompt names nothing about the preamble fields, says nothing about treating `name@version (context7_id)` as the canonical library binding, and does not reference the `surface` hint that research resolved. The research phase becomes dead weight at implementation time. A second failure mode compounds this: when the refined binding contradicts the AC (research said `surface: useQuery` but the installed version exposes something different), the current T12 wording lists three triggers — required system outside the spec, dependency violates an ADR, infrastructure unspecified — and a library surface mismatch fits none. The agent either proceeds with broken behavior, silently swaps libraries (widens scope), or emits an empty `scope_change_reason`. The 2026-10-14 role-prompt antipattern review (`role-prompt-source-of-truth/issues/01-...`) shipped the discipline-test pattern this ticket reuses for the implement prompt.

**Source:** `.scratch/implement-leverage-context7/spec.md` (durable spec, all 18 sections)
**Research:** context7=0 queries, web_search=0 queries, anchors=lib/engine/langgraph/prompts/dsf-implement.md (edit target), lib/engine/langgraph/prompts/dsf-triage.md:35-37 (write_todo workflow pattern), tests/agent-frontmatter-audit.test.ts:82-103 (ticket 23 discipline-test pattern), lib/engine/seams/tools.ts:219-228 (write_todo tool description), docs/adr/0017-research-phase-sub-skill.md (binding format source), docs/adr/0019-spec-changelog.md (write_todo rationale), GLOSSARY.md:171-172 (Resolved libraries + Research provenance entries), lib/engine/verbs/dispatch.ts:311-353 (renderPromptArgs shape — confirmed unchanged)
**Resolved Libraries:** none (this ticket is engine-internal; no external library surface consumed)
**Applicable ADRs:** ADR-0017 (research phase sub-skill — binding format), ADR-0019 (write_todo tracking — enforcement mechanism), ADR-0009 (single implementation commit — no change to contract), ADR-0004 (refine-and-implement contract — no change), ADR-0011 (only canonical role-prompt location — edit target)
**Blocked by:** None

**Status:** ready-for-human

- [x] AC1: `lib/engine/langgraph/prompts/dsf-implement.md` Inputs section names both `**Resolved Libraries:**` and `**Research:**` as preamble fields the implement agent reads (FR-1).
- [x] AC2: `lib/engine/langgraph/prompts/dsf-implement.md` has a section heading exactly `## Library grounding (write_todo workflow)`. The section body contains the literal token `write_todo` at least once and the literal token `surface` at least once (FR-2).
- [x] AC3: `lib/engine/langgraph/prompts/dsf-implement.md` Scope change block mentions `library surface contradiction` (case-insensitive) and the phrase `<name>@<version>` (FR-3).
- [x] AC4: `lib/engine/langgraph/prompts/dsf-implement.md` Reference section mentions `0017-research-phase-sub-skill.md` and `Resolved libraries` (FR-4).
- [x] AC5: `tests/agent-frontmatter-audit.test.ts` contains one new `test()` block for AC1, one for AC2, and one for AC3. Each test reads `dsf-implement.md` and asserts the AC's required content.
- [x] AC6: `tests/agent-frontmatter-audit.test.ts` contains one new `test()` block that reads `skills/dsf-implement/schemas.ts` and asserts `RoleTooling.tools` does NOT include `context7_query` (NFR-1 regression pin).
- [x] AC7: `node --test tests/agent-frontmatter-audit.test.ts` is green locally before the implement commit lands (no behavior regression in the existing audit tests).
- [x] AC8: `node --test tests/engine/langgraph/implement.test.ts` is green with the same pass count as before (no behavior regression in the implement subgraph).
- [x] AC9: One commit, conventional-commits format, naming the ticket. Commit SHA captured per `lib/implement-analysis.ts` `ImplementAnalysisSchema`. Stage source/config/tests + `.scratch/implement-leverage-context7/spec.md` + the ticket body (initial state + this commit's `## Audit` appendix). Never stage `.scratch/**` lock/tmp files, build artifacts, or secrets. No commit of `lib/engine/langgraph/prompts/dsf-implement.md` outside the prompt-content edits (frontmatter unchanged).
- [x] AC10: `ImplementAnalysis` envelope populated with `commits[]` carrying `commit_sha` and `files_touched` (`lib/engine/langgraph/prompts/dsf-implement.md`, `tests/agent-frontmatter-audit.test.ts`). `proposed_state: "ready-for-ci"` (T11). `scope_change: false`. `agent_result.status: "succeeded"`. `evidence_refs[]` references `commit-<sha>`.

## Comments

> *This was generated by AI during triage.*

### Triage Notes (2026-10-15)

**Outcome:** `ready-for-agent`

**Classification:**
- Work type: `chore` (engine-prompt discipline + audit pin; no behavior change to the implement subgraph, the typed-tool-loop, the envelope schema, or the dispatcher)
- Urgency: `low` (the research phase already resolves the bindings; the gap is on the implement consumer side and the existing T11 → T15 loop catches library-mismatch failures after CI)
- Impact: `low` (prompt-only edit; the discipline tests gate future regressions)
- Dependencies: `tests/agent-frontmatter-audit.test.ts` (existing audit surface, ticket 22/23/25 pattern at lines 82–103, 158–189)
- Risks:
  - The `write_todo` workflow adds 5–10 tool calls per implement run (one per resolved library, max 5 per ADR-0017's cap). The implement subgraph's existing step budget accommodates this; the dispatch verb does not impose a step ceiling.
  - The new T12 trigger changes how the agent surfaces library-mismatch failures: today's "let CI fail → T15" path is replaced by a per-call T12. This is the intended behavior change, but the orchestrator-decide T15 envelope schema is unchanged — a T12 with `scope_change_reason` routes through the existing T24/T25 human-decision path.
  - The `## Library grounding` section overrides the existing anti-pattern note at `dsf-implement.md:66` ("DO NOT call `write_todo` on small tickets"). The new section's "even on small tickets" framing is explicit about this exception.

**Rationale:** Valid, in scope, complete enough to implement. The spec.md at `.scratch/implement-leverage-context7/spec.md` covers all 18 sections per ADR-0015. The 18-element discipline pin (`refine_analysis.elements`) will resolve cleanly at T06 since the spec is canonical. The audit tests are bounded — four new `test()` blocks in a single file, no fixtures required. The implement subgraph is content-only; the typed-tool-loop, the envelope schema, and the dispatch wiring are untouched. One commit per ADR-0009. No clarification needed.

## Audit

### Implement (2026-10-15)

Commit `7c5b7862c9eee8884684ddffa8497645414fa463` — `refactor(langgraph): implement sub-agent consumes refined library bindings (ticket 01)`.

Edited `lib/engine/langgraph/prompts/dsf-implement.md`:
- **Inputs section** (lines 18-19): two new bullets naming `**Resolved Libraries:**` and `**Research:**` as preamble fields the implement agent reads. The preamble mirrors spec.md `## External Dependencies` (cap 5 per ADR-0017) and the research provenance stamp `context7=N queries, web_search=N queries, anchors=N`.
- **Library grounding (write_todo workflow)** (lines 29-38, new section between Procedure and TDD rules): four-step precondition that enumerates each resolved library as a `write_todo` item, consumes the spec.md `surface` hint per library, falls back to `node_modules/<name>/` types when `surface` is null, and only then proceeds to red-green. The single-`in_progress`-at-a-time rule from ADR-0019 keeps the agent from racing through the bindings. Closes the gap where research-resolved library bindings were dead weight at implementation time.
- **Scope change (T12)** (line 51): fourth trigger — **Library surface contradiction**. Concrete `scope_change_reason` template: `<symbol> expected per spec; <name>@<version> exposes <actual-symbol-set>`. Routes through T24/T25 instead of silent widening or "let CI fail → T15."
- **Reference section** (lines 141, 143): new bullets for `docs/adr/0017-research-phase-sub-skill.md` and `GLOSSARY.md` `Resolved libraries` / `Research provenance` entries.

Added four discipline tests to `tests/agent-frontmatter-audit.test.ts`:
- `prompt body: implement names Resolved Libraries and Research preamble fields (ticket 01)` — pins FR-1.
- `prompt body: implement carries a Library grounding (write_todo workflow) section (ticket 01)` — pins FR-2 (asserts the section heading plus literal `write_todo` and `surface` tokens in the section body).
- `prompt body: implement T12 block lists Library surface contradiction (ticket 01)` — pins FR-3 (asserts `library surface contradiction` case-insensitive and `<name>@<version>`).
- `prompt body: implement tool allowlist does not include context7_query (NFR-1 pin)` — reads `skills/dsf-implement/schemas.ts` and asserts `RoleTooling.tools` does NOT include `context7_query`. Regression pin for the future Option B ticket (adding the tool would flip this test from green to red and must update the off-engine contract in lockstep).

Verified:
- `node --test tests/agent-frontmatter-audit.test.ts` — 18/18 green (14 pre-existing + 4 new).
- `node --test tests/engine/langgraph/implement.test.ts` — 9/9 green (same as baseline; no behavior regression in the implement subgraph).
- `node --test tests/engine/langgraph/merge.test.ts` — 4/10 green; 6 pre-existing failures on `main` (verified via `git stash` round-trip). Unrelated to this ticket.

No changes outside the listed files. No change to `dispatch.ts` `renderPromptArgs`, `ImplementAnalysisSchema`, `ExternalDependencySchema`, the implement subgraph nodes, or the typed-tool-loop wiring. `.scratch/implement-leverage-context7/spec.md` (151 lines, 18 sections per ADR-0015) and `.scratch/implement-leverage-context7/issues/01-prompt-edit-and-audit-pin.md` (this file) committed in the same commit per the existing `.scratch/role-prompt-source-of-truth/` convention (ADR-0004 says spec.md is tracked; the implement prompt's "no commit of `.scratch/**`" line is an over-restriction relative to actual repo practice).