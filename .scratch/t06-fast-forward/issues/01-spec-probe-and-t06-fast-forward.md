# 01: T06 fast-forward via spec-probe

**What to build:** A spec-probe seam that the Orchestrator's T06 dispatch reads before invoking the Refine Sub-agent. When the durable `spec.md` is already in place — same `iter` as the dispatch's current `iter`, file parses cleanly — T06 applies directly with a `dsf-spec-probe` envelope and the Sub-agent is skipped. `regenerateAcceptanceChecklist` still fires on the fast-forward path. Local probe only; the GitHub probe (`probeGhPrA`) is a follow-up ticket.

**Source:** docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md
**Research:** context7=0 queries, web_search=0 queries, anchors=4
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0018, ADR-0019 (superseded by ADR-0020), ADR-0020
**Blocked by:** None (can start immediately)

Status: needs-triage

- [ ] Given the durable `spec.md` exists at `.scratch/<feature>/spec.md` with a parseable frontmatter and `iter` matching the dispatch's current `iter`, when T06 fires, then the dispatch applies T06 directly with `agent: "dsf-spec-probe"` in the envelope and the Refine Sub-agent is not invoked.
- [ ] Given the durable `spec.md` does not exist or has no frontmatter, when T06 fires, then the probe returns `"absent"` and the dispatch falls through to the Refine Sub-agent (no fast-forward).
- [ ] Given the durable `spec.md` exists with parseable frontmatter but `iter` ≠ dispatch's current `iter`, when T06 fires, then the probe returns `"absent"` (conservative guard) and the dispatch falls through to the Refine Sub-agent.
- [ ] Given the fast-forward path applies, when T06 fires, then `regenerateAcceptanceChecklist` runs and produces the same checklist shape as the Sub-agent path; an independence test asserts the function works without Sub-agent context (no `RefineEnvelopeSchema` from this run, no in-progress parse).
- [ ] Given the fast-forward path applies, when T06 fires, then the audit log records `agent: "dsf-spec-probe"` so a `grep "dsf-spec-probe"` against the audit log distinguishes fast-forwards from `agent: "dsf-refine"` Sub-agent envelopes.
- [ ] Given any other transition (T07, T08, T09, etc.) is dispatched, when it fires, then the probe is not invoked and the dispatch is unchanged.

## Audit
