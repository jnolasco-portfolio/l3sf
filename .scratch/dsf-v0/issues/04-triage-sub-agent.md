# 04: Triage Sub-agent

**What to build:** An incoming user request is dispatched to the Triage Sub-agent, which classifies the request (work type, urgency, impact), runs duplicate detection against existing tickets in `.scratch/`, and emits a `duplicate_analysis` block. The Orchestrator records the Triage result and transitions the ticket from `needs-triage` to one of: `ready-to-spec`, `needs-info`, `wontfix`. Demoable: submit a request, watch the ticket land at the right state with full audit history.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] `agents/dsf-triage.md` exists with prompt + tool allowlist (`read`, `glob`, `grep` only — no `edit`, no `write`, no `bash`)
- [ ] `skills/triage/SKILL.md` exists as a modified copy of matt-pocock's `triage` skill, adapted to also emit the state-machine output schema
- [ ] Orchestrator dispatches to Triage for incoming requests at `needs-triage`
- [ ] Triage emits a `duplicate_analysis` block: `is_duplicate` (true | false | uncertain), `candidate_ticket_ids[]`, `similarity_reason`, `recommended_action` (link | close_as_duplicate | continue_investigation)
- [ ] Triage may not close a ticket as a duplicate without recording the related ticket and rationale
- [ ] Triage classifies: `work_type`, `urgency`, `impact`, `dependencies`, `risks`
- [ ] Valid Triage outcomes: `needs-triage` → `ready-to-spec` (valid, in scope); `needs-triage` → `needs-info` (missing context); `needs-triage` → `wontfix` (out of scope or duplicate)
- [ ] Demo: submit a request, observe ticket land at `ready-to-spec` with full audit history including Triage's classification + duplicate_analysis
- [ ] Tests for: classification output schema, duplicate-detection heuristics, all three valid transitions
