# envelope (emit-time reference)

Reached only when emitting the envelope (step 10 of `SKILL.md`). Disclosed here so the always-loaded skill stays lean.

## agent_result shape

Validated by `lib/agent-result.ts` via `lib/engine/envelope.ts`. Required slots per sub-agent include `operation_id`, `ticket_id`, `agent`, `status`, `proposed_state`, `current_state_observed`, `evidence_refs[]`, `output_artifacts[]`, `created_at`. Full contract: `agents/l3sf-orchestrator.md` § "Sub-agent contracts".

## refine_analysis block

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

- `elements` — every template section present in the file. T06 requires all 18; a missing section is a hard rejection.
- `self_assessment` — required on every T06 output. T08 reads `isCleanSelfAssessment` to decide whether `Policy.auto_approve_spec` is honored.

### self_assessment field rules

- `scope` — `in_scope` (covers the ticket fully), `out_of_scope` (invalid or duplicates prior work), `scope_change_required` (needs material changes before it can be specified).
- `ac_coverage` — `complete` (every AC reflected in `§ Testable Acceptance Criteria`), `partial` (some reflected, gaps in `## Open Questions`), `missing` (ticket ACs the spec ignores entirely).
- `risk_count` — integer count of `risks`. `isCleanSelfAssessment` rejects when `risk_count >= 3` (the default `DEFAULT_SELF_ASSESSMENT_MAX_RISK_COUNT`).

A "clean" self-assessment is the precondition for honoring `auto_approve_spec` at T08. If you cannot produce one, set `scope: "scope_change_required"` or `ac_coverage: "partial"` and explain in `## Open Questions`.

## per-AC refinement events

For every AC carrying a `_(refined)_` marker in spec.md, append a `note` event:

```json
{
  "type": "note",
  "actor": "l3sf-refine",
  "action": "refine_acceptance_criterion",
  "criterion_index": 2,
  "from": "Given X, when Y, then Z",
  "to": "Given <context>, when <action>, then <outcome>",
  "spec_version": "1.0.0",
  "acceptance_criteria_version": "1.0.0"
}
```

Per-AC provenance also lives in the spec's `## Source notes` appendix for the human reviewer to audit.

## per-ticket ADR narrowing

After lifting the parent spec's `## Applicable ADRs` and before writing spec.md, narrow the list to the slice's scope: include every parent ADR by default; exclude only when the slice demonstrably does not touch the constraint's domain. Emit a `note` event with `action: "applicable_adrs"` carrying `{ adrs: [...], narrowing_rationale: { "ADR-XXXX": "<one-line rationale>" } }`. The Engine renders `**Applicable ADRs:**` from this event at T06 / T09.

## changelog entry format

Written by `appendChangelogEntry` in `lib/refine-spec.ts`; parsed by `parseChangelog`. Entries are newest-first.

```markdown
### [1.0.0] 2026-10-02

**Summary:** Initial spec written for ticket 01.
**Affected sections:** problem_statement, functional_requirements, testable_acceptance_criteria, open_questions.
**Research:** context7=N queries, web_search=N queries, anchors=N.
**Trigger:** T06 initial spec.
```

- `**Summary:**` — one-line description of the change. Required when the spec content changed; omit when only versions bumped.
- `**Affected sections:**` — comma-separated `SPEC_ELEMENTS` keys that changed; empty when no sections changed.
- `**Research:**` — research-phase provenance (ADR-0017). Record context7 query count, web search count, and codebase anchor count when the research phase ran.
- `**Trigger:**` — one of `T06 initial spec`, `T09 request_changes`, `T08 approved`.

First T06 writes an entry even if the spec is empty — it anchors the version history. Subsequent revisions append new entries with bumped versions.

## acceptance criterion markers

Machine-readable inline markers (defined in `lib/refine-analysis.ts:ACCEPTANCE_CRITERION_MARKER_PATTERN`). The render strips them from the body checklist but keeps them in spec.md and `## Source notes`.

```
- [ ] Given X, when Y, then Z _(lifted)_
- [ ] Given A, when B, then C _(refined)_
- [ ] Given D, when E, then F _(appended)_
- [ ] Given G, when H, then I _(dropped)_
- [ ] Given J, when K, then L _(lifted-from-source)_
- [ ] Given M, when N, then O _(researched)_
```