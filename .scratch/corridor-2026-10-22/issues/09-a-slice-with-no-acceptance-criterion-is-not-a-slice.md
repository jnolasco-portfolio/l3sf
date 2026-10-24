# A slice with no acceptance criterion is not a slice

**Status:** ready-for-agent

**Source:** the qa corridor run of 2026-10-22, reviewing the 2026-10-20 sweep's record

**Blocked by:** None

**What to build:** A ticket that points at a durable spec and carries no acceptance criterion cannot be dispatched for implementation, and the verify role does not invent one.

**Live evidence (2026-10-20, the sweep's ticket 05 — FR-3, static assets):** the sweep recorded it as an observation:

> "FR-3 has no acceptance criterion in the spec — `## Testable Acceptance Criteria` lists AC-1..AC-13, none of which covers the static assets — so the bridge's ticket 05 ships with an empty checklist and the verify role invented a criterion id (`FR-3`) for the requirement text."

The ticket went through T11, T13, T18, T20 and T28 with an empty checklist. The implement role worked from the requirement text in the spec's `## Functional Requirements` section, which is fine. The verify role had thirteen criteria to verify and **no criterion for the requirement the ticket was about**, and it invented one — a criterion id that appears nowhere in the spec, so the verification record could not be joined back to the contract it verified.

**Root shape:** the spec's `## Functional Requirements` and `## Testable Acceptance Criteria` are two views of one contract, and nothing checks that they agree. A requirement with no criterion is a hole in the spec, and the hole propagates: the slice has an empty checklist, the implement role has nothing to implement against, and the verify role has to improvise.

**Acceptance criteria:**

1. An implement dispatch refuses a ticket that carries a `**Source:**` pointer to a durable spec and no active acceptance criterion. The refusal names the reason: there is nothing to implement against and nothing to verify against, and the spec needs a criterion for that requirement.
2. The check is scoped to a SLICE — a ticket with a `**Source:**` pointer. A hand-written ticket with no source pointer is the operator's own scoping, and the human gates are there for it.
3. The refine prompt says every functional requirement has at least one acceptance criterion, and that a requirement with no criterion is a gap in the spec rather than something the implement and verify roles work around.
4. The to-tickets skill says a slice with no criterion in the parent spec is not a slice.
5. The verify prompt says its criteria are the spec's, named by their own ids, and that a requirement with no criterion is a gap in the SPEC — not a criterion for the role to write.
6. A test drives the real CLI with a slice-shaped ticket that has no checklist, and asserts the refusal and its code.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The check is a proxy.** A `**Source:**` pointer is how a slice is marked, and the pointer does not prove the ticket came from to-tickets. A slice written by hand without the pointer is not checked.
- **The engine does not check the SPEC's own coverage.** A spec whose FRs and ACs disagree is still approved at the spec gate; the slice-level refusal is where the gap surfaces. A T06 guard that reads the spec's two sections and requires every FR to be covered would catch it at the gate, but the two sections have no machine-readable link between them — an AC does not name the FR it covers — so it cannot be checked without a format change.
- **The verify role's criterion ids are not checked against the spec's.** The prompt now forbids inventing one, and the slice-level refusal means a slice always arrives with criteria, but an envelope whose `criterion_id` appears nowhere in the spec is still accepted.

## Outcome

AC 1–7 landed. The refusal is `TICKET_NO_ACCEPTANCE_CRITERIA` in `lib/engine/verbs/dispatch.ts`, gated on `role === "implement"` plus a `**Source:**` pointer plus an empty checklist, and it is pinned by `dispatch: an implement dispatch refuses a ticket with no acceptance criterion` in `tests/engine/verbs/dispatch.test.ts` (13/13 green, 2026-10-24).

The corridor carried a probe ticket for this (`/tmp/qa-todo-app-2`, `02-slice-with-no-criterion`) and it cannot reach the guard in that target. Triage closed it at T03 `wontfix` as subsumed by the completed ticket 01: its only actionable content ("Serve the static UI") is the work ticket 01 had already shipped. Triage runs before the guard exists, so no triage verdict could have reached it either way. And spec v1 covers every requirement it states (FR-1 → AC-1/AC-6/AC-7, FR-2 → AC-2/AC-3, FR-3 → AC-4/AC-5), so refine can render a checklist for any slice of it: the target no longer contains a requirement without a criterion.

End-to-end proof would need a manufactured uncovered requirement in the QA seed's spec. That proves routing, not the guard, and the guard is a pure precondition on ticket text. The unit-test pin stands as the evidence; the probe is closed unproven and the target keeps ticket 02 at `wontfix` as the record.
