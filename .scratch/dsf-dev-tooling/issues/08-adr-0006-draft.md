# 08: Hold ADRs 0007 (tracker-config module) and 0008 (drift is permanent) pending Q5/Q6

**What to build:** Hold two of the three ADR candidates the handoff (`/tmp/dsf-handoff-2026-09-17.md`) surfaced — `lib/tracker-config.ts` consolidation (Q6) and drift-is-permanent (Q5) — until the grilling round-1 answers land. ADR-0006 (intake happens before `needs-triage`) is filed separately and is in scope this pass.

**Blocked by:** None (can start immediately; this is a parking ticket)

**Status:** done

- [x] ADR-0006 drafted at `docs/adr/0006-intake-happens-before-needs-triage.md` (status: proposed) — covers the pre-state-machine nature of intake, the audit `note` event shape with empty transition fields, and the now-reconciled audit_event contradiction (ticket 06 row 17 → `docs/spec.md` §"Audit Log Requirements")
- [x] ADR-0006 cross-references updated to point at `docs/spec.md` (no longer at `spec-draft.md`)
- [x] Spec reconciliation applied to `docs/spec.md` (ticket 06 row 17 carried into the spec body)
- [x] ADR-0006 flipped from `proposed` to `accepted` (the spec is now authoritative and references ADR-0006 as the rationale for the audit_event empty-state exception; ratifying the ADR matches the user's three "go" signals)
- [x] ADR-0007 (tracker-config module / `lib/tracker-config.ts`) — held pending Q6
- [x] ADR-0008 (drift is permanent) — held pending Q5
- [x] No edits to `lib/orchestrator-intake.ts` — the parsers (`parseTrackerKind`, `parsePRsFlag`, `hasValidTrackerTitle`) stay where they are until Q6 answers whether they should move
- [x] No edits to the orchestrator prompt — the "Drift between issue and mirror is acceptable for Phase 1" line at `agents/dsf-orchestrator.md:39` stays as prose; promoting it to an ADR pre-empts Q5
- [x] No changes to `docs/agents/issue-tracker.md` — drift language, if it becomes an ADR, belongs in `docs/adr/0008-*.md`, not in the tracker doc

## Why these two are held and not drafted

**ADR-0007 (tracker-config module).** Q6 asks whether `parseTrackerKind` (in `lib/orchestrator-intake.ts`), `parsePRsFlag` (in `lib/orchestrator-intake.ts`), and `hasValidTrackerTitle` (in `lib/boot-check.ts`) should move to a dedicated `lib/tracker-config.ts`. If we draft and ratify the ADR now, we either:

- Move the parsers and then potentially reverse it (cheap to do, expensive to undo if a third caller appears mid-cycle), or
- Keep them in place and write an ADR that just says "they're in the right place", which violates the "result of a real trade-off" criterion (ADR-FORMAT.md).

The skill (`domain-modeling`, "Offer ADRs sparingly") says skip the ADR when the cost of changing your mind later is low; moving three parsers between two files is low-cost, so the ADR is not justified yet.

**ADR-0008 (drift is permanent).** Q5 asks whether drift between a remote issue and its local mirror is permanent (the current Phase 1 stance) or whether reconciliation is ever required. The orchestrator prompt already states "Drift between issue and mirror is acceptable for Phase 1" at line 39. Promoting that to an ADR pre-empts Q5: ratifying the ADR would force Q5's answer to "permanent", which the user has not yet given.

## When to revisit

- **ADR-0007** — when a third caller for any of the three parsers appears (today there are two: `boot-check.ts` and `intake-runtime.ts`). At that point the "one concept = one file" convention from `CONTEXT.md` (and the prior session's handoff) starts to bite, and the ADR becomes justified.
- **ADR-0008** — when the grilling round-1 Q5 lands. If the answer is "drift is permanent", the ADR is one paragraph; if the answer is "drift is reconciled under condition X", the ADR is longer but still single-decision.

## What this ticket explicitly does NOT do

- Does NOT file ADR-0007 or ADR-0008. Both are deferred to the grilling round-1 close-out.
- Does NOT modify any `lib/` file. The parsers stay where they are.
- Does NOT modify the orchestrator prompt's drift language.
- Does NOT promote ADR-0006 to status `accepted`. It is filed as `proposed` so the user can review it before it lands. Acceptance is the user's call.

## How to verify

1. `ls docs/adr/` — confirm `0006-intake-happens-before-needs-triage.md` is present and `0007`/`0008` are absent.
2. `cat docs/adr/0006-intake-happens-before-needs-triage.md` — confirm status: proposed frontmatter and the three-section body (Context / Considered options / Consequences).
3. `git diff lib/` — should be empty.
4. `git diff agents/` — should be empty.
5. `npm test` and `npm run typecheck` — should be unchanged.

## Follow-ups parked

- F1 — Q1–Q8 grilling closed in ticket 09 (Q5 and Q6 answered); ADR-0007 candidate reconsidered — see ticket 10 for the consolidated parser refactor (a code change, not an ADR). **Resolved.**
- F2 — User review of ADR-0006; on approval, flip status from `proposed` to `accepted`. **Resolved: ADR-0006 flipped to `accepted`.**
- F3 — Spec reconciliation done in this session; `docs/spec.md` §"Audit Log Requirements" carries the intake-event exception paragraph (ticket 06 row 17). No follow-up needed. **Resolved.**
