---
name: refine
description: Write a durable, versioned specification at .scratch/<feature>/spec.md for a ready-to-spec ticket, covering the full 18-section template, after running the dsf-research sub-skill, and emit a RefineAnalysis.
---

# refine

Take a ticket in `ready-to-spec` and produce a durable, versioned specification at `.scratch/<feature>/spec.md` that a human can approve and an implementer can build against. The Orchestrator enforces the state machine; this skill is the procedural depth the Refine Sub-agent (`agents/dsf-refine.md`) loads when it runs.

DSF-authored. The interview patterns draw on matt-pocock's [idea-spec](https://github.com/mattpocock/skills) and [user-story-spec](https://github.com/mattpocock/skills) skills as references; this skill's output contract (a machine-inspectable spec file + a `RefineAnalysis` envelope block, with a human approval gate before implementation begins) is DSF's own.

## Reference docs

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/refine-analysis.ts`: the `RefineAnalysis` schema, the 18-element template (`SPEC_ELEMENTS`), canonical headings (`SPEC_SECTION_HEADINGS`), and the `RefineApproval` human-decision schema — the only shapes the Orchestrator accepts.
- `lib/refine-spec.ts`: `parseRefineSpec` and `specMetadataMatches` — the parser the Orchestrator runs against the file you write to verify the versions you claim.
- `docs/adr/0004-git-policy-tracked-specs-gitignored-state.md`: spec files are tracked in git and live under `.scratch/<feature>/spec.md`.
- `docs/adr/0016-18-section-spec-template.md`: 18-section template rationale.
- `docs/adr/0017-research-phase-sub-skill.md`: research phase surface.
- `docs/adr/0018-thin-ticket-source-pointer.md`: source-pointer lift path for to-tickets-origin tickets.
- `docs/adr/0019-dsf-refine-source-pointer-destination-convergence.md`: source path may equal destination path in the dsf-to-spec → dsf-to-tickets → dsf-refine chain. **Superseded by ADR-0020** — source and destination are now distinct: `dsf-to-spec` writes `intent.md`, refine writes `spec.md`.
- `docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md`: rename + auto-chain + T06 fast-forward. Refine writes the durable `spec.md`; the dispatch's T06 arm can fast-forward via the spec-probe seam when the durable spec is already in place.

## Output contract

You produce one spec file and one `RefineAnalysis` block per invocation:

- File: `.scratch/<feature>/spec.md` — frontmatter with `spec_version` and `acceptance_criteria_version`, a `# <ticket-title>` narrative, and every `## ` section from the 18-element template.
- Envelope block:

```json
{
  "spec_path": ".scratch/<feature>/spec.md",
  "spec_version": "1.2.0",
  "acceptance_criteria_version": "1.1.0",
  "elements": ["problem_statement", "…", "open_questions"],
  "self_assessment": {
    "scope": "in_scope",
    "ac_coverage": "complete",
    "adr_refs": ["ADR-0005", "ADR-0025"],
    "glossary_terms": ["TicketState", "TICKET_STATES"],
    "risks": ["…"],
    "risk_count": 1
  }
}
```

The `self_assessment` block (ADR-0025, ticket 02) is required on every T06
output. T08 reads it via `isCleanSelfAssessment` to decide whether the
ticket's `auto_approve_spec` flag is honored. The rules for each field:

- `scope` — `in_scope` when the spec covers the ticket's request fully;
  `out_of_scope` when the request is invalid or duplicates prior work;
  `scope_change_required` when the request needs material changes before
  it can be specified.
- `ac_coverage` — `complete` when every acceptance criterion from the
  ticket body is reflected in `spec.md § Testable Acceptance Criteria`;
  `partial` when some are reflected and the gaps are listed in
  `## Open Questions`; `missing` when the ticket had ACs that the spec
  does not cover at all.
- `adr_refs` — the ADRs the spec cross-references in
  `## Applicable ADRs`, named by their `ADR-XXXX` ID.
- `glossary_terms` — terms from `GLOSSARY.md` the spec uses verbatim.
- `risks` — free-form list of risks the spec introduces or leaves open.
- `risk_count` — the integer count of `risks`; `isCleanSelfAssessment`
  rejects a self-assessment when `risk_count >= 3` (the default
  `DEFAULT_SELF_ASSESSMENT_MAX_RISK_COUNT`).

A "clean" self-assessment is the precondition for honoring
`Policy.auto_approve_spec` at T08. If you cannot produce one, set
`scope: "scope_change_required"` or `ac_coverage: "partial"` and explain
in `## Open Questions`.

You then fill `agent_result.proposed_state` (`spec-awaiting-human` or `needs-info`), `agent_result.reason`, a `specification` output artifact, and `evidence_refs` pointing at it. The Orchestrator reads your claimed file, checks `specMetadataMatches`, then runs the decision procedure — a mismatch or a missing template section is rejected.

## The 18-element spec template

Element (machine name) — canonical `## ` heading:

1. `problem_statement` — **Problem Statement**
2. `proposed_solution` — **Proposed Solution**
3. `out_of_scope` — **Out of Scope**
4. `user_stories` — **User Stories**
5. `functional_requirements` — **Functional Requirements**
6. `non_functional_requirements` — **Non-Functional Requirements**
7. `testing_strategy` — **Testing Strategy**
8. `testable_acceptance_criteria` — **Testable Acceptance Criteria**
9. `edge_cases` — **Edge Cases**
10. `error_handling_requirements` — **Error-Handling Requirements**
11. `external_dependencies` — **External Dependencies**
12. `codebase_anchors` — **Codebase Anchors**
13. `data_and_migration_considerations` — **Data and Migration Considerations**
14. `security_and_privacy_considerations` — **Security and Privacy Considerations**
15. `observability_requirements` — **Observability Requirements**
16. `rollback_considerations` — **Rollback Considerations**
17. `applicable_adrs` — **Applicable ADRs**
18. `open_questions` — **Open Questions**

Every section must be present, non-empty, and honest. The Orchestrator rejects a T06 proposal whose `refine_analysis.elements` does not cover all 18.

## Procedure

### 1. Read the request and the audit trail

Read the ticket body and every relevant `## Audit` event. The prior Triage classification scopes the work; a prior `request_changes` refusal tells you exactly what the human wants reworked — answer each point by name in the new version.

### 2. Resolve the lift path

Two lift paths exist (ADR-0018). Choose the right one before reading content:

| Path | Trigger | Source of 18 sections |
|---|---|---|
| `body-lift` | Ticket has `## Spec` block with 18 sections (to-spec-origin ticket) | ticket body |
| `source-pointer-lift` | Ticket has `**Source:** <path>` field (to-tickets-origin ticket) | file at `**Source:**` (`.scratch/<feature>/intent.md` in the dsf-to-spec chain, ADR-0020) |

If neither surface is present, return T07 (`needs-info`) immediately. The reason in the envelope must name the missing surface:

> Ticket has no source content to lift. Attach a `## Spec` block (problem statement, solution, user stories, out-of-scope) or a `**Source:**` field pointing at a parent spec before refine can proceed. Tickets from `dsf-to-spec` include a `## Spec` block; tickets from `dsf-to-tickets` include a `**Source:**` field.

This rule exists so the spec.md always has a known provenance and the chain (to-spec / to-tickets → refine) is never silently bypassed.

### 3. Lift source content (one-pass copy)

For each of the 18 sections, copy the source content into the section as the first draft. Subsequent steps refine that draft.

- **`body-lift`**: read the 18 sections from the ticket's `## Spec` block directly. No fold; section N in the ticket maps to section N in spec.md.
- **`source-pointer-lift`**: open the file at `**Source:**`, read its 18 sections directly. Same one-pass mapping. In the dsf-to-spec chain the file is `intent.md`; refine copies content from `intent.md` to `spec.md`.

If a source section is present but empty, mark the corresponding target section `TBD — to be derived` and continue.

### 4. Run the research phase (ADR-0017)

Call `skill_run('dsf-research', { ticket_id, feature, sections: [...18 section names...] })`. The research sub-skill returns a `ResearchArtifact` envelope:

- `external_dependencies` → `## External Dependencies`
- `codebase_anchors` → `## Codebase Anchors`
- `recommendations` → merged into `## Proposed Solution` with `_(researched)_` provenance marker
- `adr_compliance` → merged into `## Applicable ADRs`

If the ticket carries a `**Research: false**` opt-out flag, skip this phase and rely on the source content alone.

If `skill_run('dsf-research')` returns blocked or fails, the refine pass emits T07 (`needs-info`) with a reason naming the research failure.

### 5. Ground the spec in the repo

Glob and grep, don't guess. Every functional requirement should map onto a file, module, config surface, or data path that actually exists (or a gap you name explicitly). `applicable_adrs` must name real ADRs under `docs/adr/`.

### 6. Write the file

Frontmatter first, so versions are machine-readable:

```markdown
---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---
```

`iter` is the T06 round count: 1 for the first T06 dispatch, 2 for a T09 re-dispatch, etc. The dispatch passes the current iter to the Refine subgraph via the `current_iter` state field (see `lib/engine/dispatch.ts:RunAgentInput.currentIter` and `lib/engine/langgraph/subgraphs/refine.ts`). The emit node stamps it onto the frontmatter so the spec-probe seam (`lib/engine/seams/spec-probe.ts`) can match the on-disk file's iter against the dispatch's current iter on a subsequent T06 (ADR-0020). When the dispatch did not pass a current iter, the emit falls back to the iter already in the existing spec.md (re-refine of a previously-written spec preserves the round count) and finally defaults to "1".

Then a `# <ticket-title>` narrative paragraph and the 18 `## ` sections in template order. Version rules:

- Bump `spec_version` on any substantive content change.
- Bump `acceptance_criteria_version` whenever the acceptance criteria change — independently from `spec_version` (the criteria are the implementation's contract, the spec is the design).
- Revisions after `request_changes` must bump and must name the requested change in the audit trail.

### 7. Write honest acceptance criteria

Each `testable_acceptance_criteria` entry must be verifiable: `Given <context>, when <action>, then <observable outcome>`. If a criterion cannot be stated that way, it belongs in `open_questions`, not in the criteria list. `open_questions` is a first-class section — write named questions with owners or resolution paths, not placeholders.

**Per-AC provenance (ADR-0014 / Position D).** Refine is a quality gate, not a courier. For every criterion in `## Testable Acceptance Criteria`:

- **Lift verbatim by default.** If the source AC (from ticket body or parent spec) is clear and testable, copy it as-is. Mark the line with `_(lifted)_`.
- **Tighten wording when needed.** When the source is ambiguous, contains a typo, or breaks the Given/When/Then shape, rewrite the criterion. Mark the line with `_(refined)_` and preserve the original wording in `## Source notes`. The original's verbatim text goes there so a reviewer can audit the edit.
- **Flag missing coverage in `open_questions`.** When the source produced no AC for an edge case the spec obviously needs, write the question into `open_questions` and let the human gate decide. **Refine never adds ACs directly to `## Testable Acceptance Criteria`.**
- **Drop an AC only on T09.** Dropping an AC the source produced is allowed during a request_changes round (T09). Mark the line with `_(dropped)_` and note the drop in `## Source notes`. Dropped ACs render to the body checklist's `### Dropped` subsection; the implementer's checked marks on a dropped item survive the render so in-flight work is not lost.

**Marker syntax** (machine-readable, defined in `lib/refine-analysis.ts`):

```
- [ ] Given X, when Y, then Z _(lifted)_
- [ ] Given A, when B, then C _(refined)_
- [ ] Given D, when E, then F _(appended)_
- [ ] Given G, when H, then I _(dropped)_
- [ ] Given J, when K, then L _(lifted-from-source)_
- [ ] Given M, when N, then O _(researched)_
```

The marker is `_(<tag>)_` at the end of the line. The pattern is `ACCEPTANCE_CRITERION_MARKER_PATTERN` in `lib/refine-analysis.ts`. The render strips markers from the body checklist but keeps them in spec.md and in `## Source notes`.

### 8. Write the changelog entry

After writing spec.md, append a changelog entry to the file's `## Changelog` section. The entry records what changed, which versions were bumped, and why. Use `appendChangelogEntry` in `lib/refine-spec.ts` — it handles inserting the entry before existing ones (newest first) or creating the section when absent.

**Entry format:**

```markdown
### [1.0.0] 2026-10-02

**Summary:** Initial spec written for ticket 01.
**Affected sections:** problem_statement, functional_requirements, testable_acceptance_criteria, open_questions.
**Research:** context7=N queries, web_search=N queries, anchors=N.
**Trigger:** T06 initial spec.
```

Fields:

- `**Summary:**` — one-line description of the change. Required when the spec content changed. Omit when only versions bumped without content change.
- `**Affected sections:**` — comma-separated list of `SPEC_ELEMENTS` keys that changed. Empty when no sections changed.
- `**Research:**` — research-phase provenance (ADR-0017). Record context7 query count, web search count, and codebase anchor count when the research phase ran.
- `**Trigger:**` — what event triggered this revision. One of: `T06 initial spec`, `T09 request_changes`, `T08 approved`.

**Version rules:**

- `spec_version` bumps on any substantive content change to the spec (new sections, rewritten requirements, etc.).
- `acceptance_criteria_version` bumps independently when the AC list changes (new ACs added, wording tightened, ACs dropped).
- Both versions live in the frontmatter; the changelog entry records both so the version history is auditable.

**First T06 writes an entry even if the spec is empty.** An initial entry with `spec_version: "1.0.0"` anchors the version history. Subsequent revisions append new entries with bumped versions.

### 9. Choose a proposed state

- `spec-awaiting-human` (T06) — spec complete and honest. The Orchestrator transitions and pauses for human approval.
- `needs-info` (T07) — essential context is missing and you will not fabricate scope. List the questions in `reason`.

### 10. Emit the envelope

Build the `agent_result` envelope (see `agents/dsf-orchestrator.md` § "Sub-agent contracts") with:

- `agent`: `"dsf-refine"`.
- `status`: `"succeeded"` for any normal outcome; `"failed"` only if you could not produce a spec at all (then `proposed_state: null`).
- `current_state_observed`: `"ready-to-spec"` (the only state you are called from).
- `proposed_state`: `spec-awaiting-human` or `needs-info`.
- `reason`: short prose — spec version, acceptance-criteria version, what the spec claims.
- `refine_analysis`: the block from the output contract, with `elements` listing every template section present in the file.
- `output_artifacts`: the spec file as `type: "specification"`, `evidence_refs` pointing at its `artifact_id`.
- `created_at`: ISO 8601 timestamp.
- `operation_id`: unique per invocation.
- **Per-refinement events (ADR-0014).** For every AC that carries a `_(refined)_` marker in spec.md, append a `note` event to the envelope's `audit_events` (or, if the envelope shape is fixed, surface them via `output_artifacts[].notes`):

  ```json
  {
    "type": "note",
    "actor": "dsf-refine",
    "action": "refine_acceptance_criterion",
    "criterion_index": 2,
    "from": "Given X, when Y, then Z",
    "to": "Given <context>, when <action>, then <outcome>",
    "spec_version": "1.0.0",
    "acceptance_criteria_version": "1.0.0"
  }
  ```

  The Engine writes a single `note` audit event recording the body-checklist render (`regenerateAcceptanceChecklist` in `lib/ticket-file.ts`); per-AC refinement events live alongside it in the spec's `## Source notes` appendix for the human reviewer to audit.

- **Per-ticket ADR narrowing (ADR-0018).** After lifting the parent spec's `## Applicable ADRs` and before writing spec.md, narrow the list to the slice's scope: include every parent ADR by default; exclude only when the slice demonstrably does not touch the constraint's domain. Emit a `note` audit event with `action: "applicable_adrs"` carrying `{ adrs: [...], narrowing_rationale: { "ADR-XXXX": "<one-line rationale>" } }`. The Engine renders `**Applicable ADRs:**` from this event at T06 / T09.

You do not write the ticket file. The Orchestrator writes the ticket based on your envelope. You do not commit, push, or open a PR.

## Hard rules

- **Never propose a transition other than T06 or T07.** Anything else fails the state-machine guard.
- **Never omit a template section.** `refine_analysis.elements` must cover all 18; a missing section is a hard rejection.
- **Never claim a version you did not write into the file.** The Orchestrator verifies `specMetadataMatches` before dispatching.
- **Never write anywhere except `.scratch/<feature>/spec.md`.** The agent's allowlist is `read`, `glob`, `grep`, `write`, `skill_run`; the write scope is exactly the spec file.
- **Never fabricate scope.** Under-specified requests go back as T07 (`needs-info`).
- **Never skip the research phase without an opt-out.** The ticket must carry `**Research: false**` to skip research; otherwise call `skill_run('dsf-research')` (ADR-0017).
- **Never inline the spec content twice.** One lift per ticket — either `body-lift` or `source-pointer-lift`. Don't read the parent if the ticket body has the content; don't read the ticket body if `**Source:**` is present (ADR-0018).

## Human-approval gate (how this ends)

The Orchestrator transitions to `spec-awaiting-human` and pauses. A human then approves, requests changes, or rejects via a `refine_approval` block:

```json
{
  "decision": "approve_refinement" | "request_changes" | "reject",
  "spec_version": "1.0.0",
  "acceptance_criteria_version": "1.0.0",
  "rationale": "…"
}
```

- `approve_refinement` → T08 `spec-awaiting-human` -> `ready-to-implement`. The approval is recorded in `## Audit` referencing the exact spec and acceptance-criteria versions.
- `request_changes` → T09 back to `ready-to-spec`; you will be re-invoked on the next pass to revise and bump.
- `reject` → T10 `wontfix` the ticket.

Approval changes none of your duties — the spec file, its versions, and its template coverage are the deliverable a human is approving.