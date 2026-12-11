# Bug: the docs still describe the `blocked` transitions as Phase-1 deferred, but `ac63f71` activated them

**Found during:** qa-e2e-l3sf (post-sweep review of the transition matrix exclusions), 2026-10-16
**Component:** `lib/state-machine.ts` (header comment + `phase1` flag), `docs/spec.md` § Blocked-State Persistence, `docs/adr/0005-phase-1-main-path-only.md`
**Severity:** low (documentation only; no reachable misbehaviour today)
**Environment:** L3SF_HOME at `ecb153c` (base), any model
**Status:** FIXED (docs corrected alongside this report; `lib/state-machine.ts` comment and `phase1` field doc, `docs/spec.md`, ADR-0005 amendment)

## Symptom

Four places describe the `blocked` transitions (T04, T15, T22, T30, T31, T32) as
deferred to Phase 2 and say the engine refuses them. All four are stale. They
were activated in `ac63f71` ("chore(phase-2): activate T04, T15, T22, T30, T31,
T32 transitions"), an ancestor of HEAD that changed code and tests but touched no
docs.

| Site | Stale claim |
|---|---|
| `lib/state-machine.ts:1-4` (header) | "Phase 1 excludes every transition involving it (T04, T15, T22, T30, T31, T32) — see ADR-0005 and the per-transition `phase1` flag below" |
| `docs/spec.md:280` | "Phase 1 refuses every transition to or from `blocked`" |
| `docs/adr/0005-phase-1-main-path-only.md:7` (status: accepted) | `blocked` and T15/T22/T30/T31/T32 "are deferred to Phase 2" |
| `skills/qa-e2e-l3sf/SKILL.md:57,310` | "Deferred to Phase 2 (do NOT exercise)" / "excluding T04/T15/T22/T30/T31/T32" |

## Why it is stale

`ac63f71` did three things:

1. Flipped `phase1: false → true` on T04/T15/T22/T30 in `lib/state-machine.ts`.
2. Added `T31`/`T32` to the `TransitionId` union and builds them synthetically in
   `findTransitionById`, `findTransitionByFromTo`, and `legalTransitionsFrom`.
3. Updated the pinning tests — `tests/state-machine.test.ts:115,164,172,178`
   assert `phase1 === true` for the `blocked` family and that
   `findLegalTransition("needs-triage", "blocked", true)` is non-null.

The result: every one of the 32 transition definitions carries `phase1: true`
(34 occurrences of `phase1: true` in the file, 0 of `phase1: false`), so
`phase1Only` filters nothing. `lib/orchestrator-decide.ts:574` calls
`findLegalTransition(status, proposed, true)` as "the canonical guard check", and
its comment claims "Phase 1 only includes main-path transitions (T01–T29 except
T04/T15/T22/T30)" — but because the flag admits them, a Sub-agent that proposed
`blocked` would be accepted. The exclusion is enforced only by the absence of a
Phase-1 role that proposes `blocked`, not by the state machine.

`PHASE_1_STATES` still excludes `blocked` (`tests/state-machine.test.ts:57`), so
the state list and the transition flag now disagree.

## Impact

No reachable failure today: Triage proposes T01/T02/T03, Refine T06/T07, and the
remaining roles never propose `blocked`. The defect is a documentation trap — the
`phase1` flag is named for an exclusion it does not perform, and the stale prose
led this sweep to exclude six transitions on a rationale ("Phase 2") that no
longer holds. It also made the sweep's own report state that T31/T32 are "absent
from `lib/state-machine.ts`", which is true of the `TRANSITIONS` array but false
of the module.

## Fix

Corrected the documentation to match the code (`ac63f71`). Scope note: the
drift is repo-wide (see "Remaining sites" below); this fix corrects the sites
that make a present-tense claim about the *transitions* — what `ac63f71`
actually changed.

Corrected:

- `lib/state-machine.ts` — header comment and the `phase1` field doc rewritten to
  record the activation and note the flag is legacy/uniform; the T16 and T23
  `guard` strings no longer call the `blocked` transitions "deferred".
- `lib/orchestrator-decide.ts` — five comments that called the human-decision
  routes "the substitute for the deferred `blocked` state" now say "substitute
  for the `blocked` state"; Step 7 no longer claims "Phase 2 adds `blocked` as a
  valid target".
- `lib/verify-analysis.ts:38` — the same "deferred" wording removed.
- `docs/spec.md` — the § Blocked-State Persistence note, the three Phase-1 notes
  that called `blocked` deferred, the canonical-state entry, the six transition
  table rows (`Phase` column: `**2 (ADR-0005)**` → `**2 (activated
  \`ac63f71\`)**`), and the two reconciliation notes now record the activation.
- `docs/adr/0005-phase-1-main-path-only.md` — appended a dated **Amendment**
  section pointing at `ac63f71`; the original decision text is retained.
- `qa-e2e-l3sf` skill (outside L3SF_HOME, no L3SF commit covers it) — the exclusion
  list now says the six are legal but not drivable live (no role proposes
  `blocked`), instead of Phase-2 deferred.

## Remaining sites (follow-up)

The same "deferred" claim survives in files this fix did not touch, because they
are role prompts / agent cards / a second skill whose text is audited by prompt
tests and should move in a reviewed change of their own:

| File | Line | Text |
|---|---|---|
| `lib/engine/seams/dispatch-t13.ts` | 137 | "the deferred-blocked substitute" |
| `lib/engine/langgraph/prompts/l3sf-ci.md` | 85 | "T15 … is deferred per ADR-0005" |
| `lib/ci-classification.ts` | 52 | "stand-in for the deferred `blocked` transition" |
| `docs/agents/triage-labels.md` | 35 | "`blocked` (T04) is deferred to Phase 2" |
| `docs/adr/0023-l3sf-ci-policy-surface.md` | 37 (G6) | "T15 … is a Phase 2 transition" |
| `docs/guide.md` | 443 | "canonical-but-Phase-1-deferred `blocked`" |
| `skills/l3sf-setup-matt-pocock-skills/triage-labels.md` | 35 | same as `docs/agents/triage-labels.md` |
| `agents/l3sf-ci.md` | 15, 45 | "T15 (Phase 2) → `blocked`" |
| `agents/l3sf-orchestrator.md` | 28 | "Phase 1: 12-state main path (`blocked` deferred)" |

`docs/spec.md:697` (invariant phase markers), `docs/spec.md:767` (merge closure
checklist), `docs/spec.md:848` (v0.2 changelog), and the ADR-0005 amendment
itself are accurate as written and were intentionally left alone.

## Follow-up (not in this fix)

Should `blocked` be reachable? If Phase 1 must refuse it, the `phase1` flag needs
to become meaningful (`phase1: false` on the six) or the decision layer needs an
explicit `blocked` guard; the three pinning tests would flip with it. That is a
decision for the maintainer, recorded here rather than actioned, because
reverting `ac63f71` would undo a deliberate activation.
