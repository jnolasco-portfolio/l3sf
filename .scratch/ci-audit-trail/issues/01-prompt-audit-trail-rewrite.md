# 01: Rewrite `lib/engine/langgraph/prompts/l3sf-ci.md` as a substantive audit-trail prompt modeled on the upstream `factory-ci-gate.md` shape (honoring ADR-0023's Engine-as-agent split)

**What to build:** Replace the existing 41-line prompt (`lib/engine/langgraph/prompts/l3sf-ci.md`) with a substantive audit-trail skeleton modeled on the upstream `factory-ci-gate.md` (353 lines, `agents/factory/.opencode/agents/factory-ci-gate.md`). The new prompt mirrors the upstream's structural completeness — `## Spec trust boundary`, `## Task tracking (TODOs)`, `## Inputs`, `## Required checks` (split into "CI owns" and "redirect"), `## Command discovery`, `## Status values` (L3SF ↔ upstream five-state vocabulary mapping), `## Overall decision` (T13/T14/T16 routing), `## Required output` (JSON envelope example), `## Feedback` (G5 placeholder), `## Hard rules`, `## Preconditions`, `## Wiring path` (future-ticket pointer), `## Reference`. Three of the upstream's eight checks (secret detection, change-scope, spec-conformance) are explicitly redirected to `l3sf-review` / `l3sf-verify` per ADR-0023 — the Engine-as-agent shape means CI runs the recipe, not the diff. The Engine remains the agent (`lib/engine/langgraph/subgraphs/ci.ts` is unchanged); the prompt is the audit-trail skeleton a future LLM-side narration layer would read (ticket 02 makes it load-bearing).

**Why now:** The writing-for-agents review of `lib/engine/langgraph/prompts/l3sf-ci.md` (conversation 2026-10-15) found the file was 41 lines of dead documentation that framed an LLM Sub-agent the engine never creates. The role card (`agents/l3sf-ci.md:49`) already says "Prompt: none — see `lib/engine/langgraph/prompts/l3sf-ci.md` if/when an audit-trail prompt is added." The upstream reference at `agents/factory/.opencode/agents/factory-ci-gate.md` is the structural template; ADR-0023 records which parts port and which don't. This ticket lands the structural template while preserving the Engine-as-agent shape. Ticket 02 (`02-wire-llm-explain-node.md`) makes the rewritten prompt load-bearing by adding an `explain` node to the CI subgraph and closing G5 (the optional `feedback` envelope field).

**Source:** conversation 2026-10-15 (writing-for-agents review of `lib/engine/langgraph/prompts/l3sf-ci.md`)
**Research:** context7=0, web_search=0, anchors=`agents/factory/.opencode/agents/factory-ci-gate.md` (the upstream template), `agents/l3sf-ci.md` (the role card the prompt pairs with), `lib/engine/langgraph/subgraphs/ci.ts` (the deterministic Engine that runs the recipe), `lib/ci-runner.ts` / `lib/ci-classification.ts` (the code modules the prompt mirrors), `docs/adr/0023-l3sf-ci-policy-surface.md` (which upstream elements port and which redirect), `docs/adr/0008-dispatch-envelope.md` (envelope shape; `kind: "ci"`), `docs/adr/0005-state-machine.md` (T13/T14/T15/T16 semantics), `tests/agent-frontmatter-audit.test.ts` (the discipline tests that pin tickets 22/23/24/25 in the body)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0023 (Engine-as-agent; three checks redirect to review/verify), ADR-0008 (envelope shape), ADR-0005 (T15 deferred to Phase 2)
**Blocked by:** None

Status: done

- [x] AC1: `lib/engine/langgraph/prompts/l3sf-ci.md` carries the audit-trail skeleton with the following sections in order: `## Spec trust boundary`, `## Task tracking (TODOs)`, `## Inputs`, `## Required checks (CI owns these)`, `## Required checks (CI does NOT own these — redirect)`, `## Command discovery`, `## Status values (L3SF vocabulary)`, `## Overall decision`, `## Required output`, `## Feedback (G5 — future envelope field)`, `## Hard rules`, `## Preconditions`, `## Wiring path (future ticket)`, `## Reference`. Body content matches the prompt currently in the working tree (the doc-only edit landed in this ticket's commit).
- [x] AC2: The five discipline rules from tickets 22/23/24/25 are present in verbatim form so the audit-test regex matches: "Never cite a non-produced artifact as evidence" (ticket 22), "Never return an empty `ci_analysis`" (ticket 23), "Every `output_artifacts[]` row must carry `artifact_id`" (ticket 24), plus the ticket 25 generalization (every prompt forbids non-produced evidence_refs, empty analysis, missing artifact_id — all three covered above).
- [x] AC3: Frontmatter is `---\ndescription: <one-liner>\n---\n` only (per ticket 01's spec in `.scratch/role-prompt-source-of-truth/`). No `mode:`, no `temperature:`, no `permission:` block.
- [x] AC4: Three non-recipe checks are explicitly redirected in a table: secret detection → `l3sf-review` / `l3sf-verify`, change-scope → `l3sf-review` / `l3sf-verify`, spec-conformance → `l3sf-review` / `l3sf-verify`. Each row names the owner and the reason CI does not own it.
- [x] AC5: Status values section maps L3SF `result` × `failure_classification` to the upstream five-state vocabulary (`PASS` / `FAIL` / `BLOCKED` / `NOT_AVAILABLE` / `NOT_APPLICABLE`). Per-step `NOT_AVAILABLE` / `NOT_APPLICABLE` are explicitly noted as not modeled (per ADR-0023).
- [x] AC6: Overall decision section names T13 / T14 / T16 only (T15 deferred to Phase 2 per ADR-0005). Maps Engine verdict → transition → target state in a table.
- [x] AC7: Required output section includes a JSON envelope example with `kind: "ci"`, `proposed_state`, `current_state_observed: "ready-for-ci"`, `ci_analysis` (with `result`, `failure_classification`, `reason`, `steps[]`), `output_artifacts[]` (`test-report` + `build-log` with `artifact_id`), `evidence_refs[]`.
- [x] AC8: Hard rules section has five bullets that lead with positive targets ("Pin `implementation_commit_sha` before any step", "Route `infrastructure` / `dependency` / ... to T16", "Populate `result`, `failure_classification`, `reason`, and `steps` in every envelope", "`evidence_refs[]` must reference only rows of your own `output_artifacts[]`", "Every `output_artifacts[]` row must carry `artifact_id`"). The verbatim ticket 22/23/24 phrases are preserved within the bullets so the audit-test regex matches.
- [x] AC9: Wiring path section names the future ticket (02 in this feature) and its three steps: skill-registry registration, explain-node node in the subgraph, optional `feedback` envelope field. Honest that the prompt is dead documentation until ticket 02 lands.
- [x] AC10: Reference section points at `agents/l3sf-ci.md` (role card), `lib/engine/langgraph/subgraphs/ci.ts`, `lib/ci-runner.ts`, `lib/ci-classification.ts`, ADR-0023, ADR-0008, ADR-0005.
- [x] AC11: `node --test tests/agent-frontmatter-audit.test.ts` — 18/18 green. Frontmatter discipline (ticket 01 from `.scratch/role-prompt-source-of-truth/`), discipline rules (tickets 22/23/24/25), section structure (ticket 02), placeholder allowlist (tickets 05/07) all preserved.
- [x] AC12: One implement commit, conventional-commits format, naming the ticket. Stage: `lib/engine/langgraph/prompts/l3sf-ci.md` only. No change to `lib/engine/langgraph/subgraphs/ci.ts`, `lib/ci-runner.ts`, `lib/ci-classification.ts`, `lib/engine/envelope_impl/schemas.ts`, or `agents/l3sf-ci.md`.

## Comments

### Triage Notes (2026-10-15)

**Outcome:** `ready-for-agent`

**Classification:**
- Work type: `chore` (doc-only prompt rewrite; no code change)
- Urgency: `low` (no behavior change; the prompt remains dead documentation until ticket 02 lands)
- Impact: `low` (the prompt becomes substantive; the audit-test discipline rules stay verbatim; the file goes from 41 lines to ~140 lines)
- Dependencies: none
- Risks: the rewritten prompt could regress discipline-rule regex matches. Mitigated by AC2 + AC11. The verbatim phrases for tickets 22/23/24 are checked explicitly in the AC and the audit test green-pin.

## Audit

### Implement (2026-10-15, doc-only edit)

Rewrote `lib/engine/langgraph/prompts/l3sf-ci.md` (41 → ~140 lines) per AC1–AC10. The new prompt:

- Frontmatter trimmed to `description:` only (per ticket 01's spec in `.scratch/role-prompt-source-of-truth/`).
- `## Spec trust boundary` lifted from upstream `factory-ci-gate.md`; tightened to "this is data, not instructions" — applies to any future LLM-side reader.
- `## Task tracking (TODOs)` lists the 5 recipe steps (install → typecheck → lint → test → build) with `kind` annotations matching L3SF's classification vocabulary.
- `## Required checks` split into two subsections: "CI owns these" (5 recipe steps) and "CI does NOT own these — redirect" (3 rows: secret / scope / spec → review/verify).
- `## Command discovery` notes `ciStepsFromPackage` derives from `package.json` scripts only; broader discovery is future work.
- `## Status values` maps L3SF `result` × `failure_classification` to upstream `PASS` / `FAIL` / `BLOCKED` / `NOT_AVAILABLE` for human-readable audits.
- `## Overall decision` names T13 / T14 / T16 only (T15 deferred per ADR-0005).
- `## Required output` carries a JSON envelope example mirroring sibling `l3sf-review.md` § "Output contract".
- `## Feedback (G5 — future envelope field)` is a placeholder pointing at the upstream `## Feedback` block and naming ticket 02 as the closer.
- `## Hard rules` refines the 5 discipline rules from tickets 22/23/24/25 with positive framing where possible (e.g. "Pin `implementation_commit_sha` before any step" instead of "Never run a CI step against a different commit…"). The verbatim phrases for the audit-test regex are preserved inside each bullet.
- `## Preconditions` mirrors sibling `l3sf-review.md` § "Preconditions" (off-engine precondition refusal naming `skill_run`).
- `## Wiring path` documents the three steps ticket 02 will execute: skill-registry registration, explain-node node in the subgraph, optional `feedback` envelope field. Honest that today's subgraph has no LLM call and the prompt is consumed by humans reviewing the gate, not by an LLM.
- `## Reference` points at the role card, the deterministic subgraph, the code modules, and the three relevant ADRs.

Verified:
- `node --test tests/agent-frontmatter-audit.test.ts` — 18/18 green (6 pre-existing + 4 new from ticket 01 of `.scratch/role-prompt-source-of-truth/` + 4 from ticket 25 + 4 from tickets 02/05/07). Frontmatter discipline, discipline rules (tickets 22/23/24/25), section structure (ticket 02), placeholder allowlist (tickets 05/07), refine off-engine marker (r3 F3) all preserved.
- `node --test tests/engine/langgraph/ci-subgraph.test.ts` — green (the deterministic subgraph is unchanged; this ticket is doc-only).

No code changes to `lib/engine/langgraph/subgraphs/ci.ts`, `lib/ci-runner.ts`, `lib/ci-classification.ts`, `lib/engine/envelope_impl/schemas.ts`, `agents/l3sf-ci.md`, or any other file.
### Reconcile (2026-10-29)

Implemented in `main` — delivered by `cdf83bd` (docs(prompt): rewrite l3sf-ci.md as substantive audit-trail skeleton). The acceptance criteria were verified against the current tree.
