# 04: Triage Sub-agent

**What to build:** An incoming user request is dispatched to the Triage Sub-agent, which classifies the request (work type, urgency, impact), runs duplicate detection against existing tickets in `.scratch/`, and emits a `duplicate_analysis` block. The Orchestrator records the Triage result and transitions the ticket from `needs-triage` to one of: `ready-to-spec`, `needs-info`, `wontfix`. Demoable: submit a request, watch the ticket land at the right state with full audit history.

**Blocked by:** 03

**Status:** ready-for-agent

- [x] `agents/dsf-triage.md` exists with prompt + tool allowlist (`read`, `glob`, `grep` only — no `edit`, no `write`, no `bash`)
- [x] `skills/triage/SKILL.md` exists as a modified copy of matt-pocock's `triage` skill, adapted to also emit the state-machine output schema
- [x] Orchestrator dispatches to Triage for incoming requests at `needs-triage`
- [x] Triage emits a `duplicate_analysis` block: `is_duplicate` (true | false | uncertain), `candidate_ticket_ids[]`, `similarity_reason`, `recommended_action` (link | close_as_duplicate | continue_investigation)
- [x] Triage may not close a ticket as a duplicate without recording the related ticket and rationale
- [x] Triage classifies: `work_type`, `urgency`, `impact`, `dependencies`, `risks`
- [x] Valid Triage outcomes: `needs-triage` → `ready-to-spec` (valid, in scope); `needs-triage` → `needs-info` (missing context); `needs-triage` → `wontfix` (out of scope or duplicate)
- [x] Demo: submit a request, observe ticket land at `ready-to-spec` with full audit history including Triage's classification + duplicate_analysis
- [x] Tests for: classification output schema, duplicate-detection heuristics, all three valid transitions

## Implementation summary

- `lib/triage-analysis.ts` — the `TriageAnalysis` schema (classification + duplicate_analysis blocks), constants (`WORK_TYPES`, `URGENCY_LEVELS`, `IMPACT_LEVELS`, `IS_DUPLICATE_VALUES`, `DUPLICATE_RECOMMENDED_ACTIONS`), and the `validateTriageAnalysis` validator. Three builder helpers (`buildTriageClassification`, `buildTriageDuplicateAnalysis`, `buildTriageAnalysis`) and four type guards.
- `lib/triage-duplicate-detection.ts` — the deterministic heuristic: `tokenize` (lowercase, drop punctuation, drop tokens < 2 chars, drop ~70 stop words) + `jaccardSimilarity` + `detectDuplicates` (returns a `TriageDuplicateAnalysis`). `DEFAULT_SIMILARITY_THRESHOLD = 0.5`, `topK = 3`. The Triage Sub-agent may override with its own judgement when the heuristic misses a rephrased duplicate or flags a false positive.
- `lib/agent-result.ts` — added an optional `triage_analysis: TriageAnalysis | null` field to the `AgentResult` envelope, re-using the `TriageAnalysis` schema and validator from `lib/triage-analysis.ts` so the envelope boundary enforces the same union constraints as the standalone validator. All other Sub-agents leave it `null` (default).
- `lib/orchestrator-decide.ts` — added a T03-specific guard at step 9b: a `wontfix` proposal is rejected unless it carries a populated `triage_analysis` (Triage closes tickets via its structured block), and when `duplicate_analysis.is_duplicate` is `true` the `candidate_ticket_ids` list must be non-empty AND the `reason` must be non-empty. Each failure produces a `rejection` audit event and leaves `Status:` unchanged.
- `agents/dsf-triage.md` — the Triage Sub-agent prompt. Read-only tool allowlist (`read`, `glob`, `grep` only — `edit`, `write`, `bash`, `webfetch` all denied). Hard rules forbid illegal transitions and unrecorded duplicate closes.
- `skills/triage/SKILL.md` — the DSF-runtime triage skill. Modified copy of matt-pocock's `triage` skill: same five-role vocabulary but anchored to DSF's state-machine transitions (T01/T02/T03) rather than matt's five-state label system. Documents the output contract, the procedure, the heuristic thresholds, and the hard rules.
- `agents/dsf-orchestrator.md` — updated the "On a request" section to describe the dispatch to Triage, the role of the Sub-agent, the T03 duplicate-rationale guard, and the `triage_analysis` field on the envelope.

## Test layout

- `tests/triage-analysis.test.ts` — 29 tests: constants, type guards, validator (accept/reject paths), builders.
- `tests/triage-duplicate-detection.test.ts` — 19 tests: `tokenize`, `jaccardSimilarity`, `detectDuplicates` (empty candidates, clearly different, near-identical, weak overlap, ranking, custom threshold, topK, reason text, empty-body filter, output shape).
- `tests/orchestrator-decide.test.ts` — 33 tests total (25 existing + 8 new): the T03 duplicate-rationale guard (`is_duplicate: false` accepted, `is_duplicate: 'uncertain'` accepted, `is_duplicate: true` with candidate accepted, `is_duplicate: true` without candidate rejected, `is_duplicate: true` with empty reason rejected; T01 and T02 unaffected).
- `tests/triage-transitions.test.ts` — 7 end-to-end smoke tests: T02 lands at `ready-to-spec` with full audit, T01 lands at `needs-info`, T03 lands at `wontfix` with the related ticket recorded in the audit event, duplicate detection against existing tickets, novel request is not flagged, T03 without candidate is rejected, dispatch leaves no stranded `.tmp` / `.lock` files.

Total: 192 tests, all passing. Full typecheck clean.
