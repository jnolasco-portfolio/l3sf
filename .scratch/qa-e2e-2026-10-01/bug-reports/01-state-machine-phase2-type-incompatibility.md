# Bug 01 — `lib/state-machine.ts` fails typecheck after Phase 2 transition activation

## Severity
Blocker. `npm run typecheck` exits non-zero. 17 of the 34 type errors trace to
this single root cause.

## Symptoms
- `npm run typecheck` → 34 errors total; 17 originate in `lib/state-machine.ts`.
- Sample errors (from `npm run typecheck` baseline captured 2026-10-01):
  - `lib/state-machine.ts(459,12): error TS2352: Conversion of type '{ id: "T32"; from: "blocked"; to: "any-active"; ... }' to type 'TransitionDefinition' may be a mistake because neither type sufficiently overlaps with the other.`
  - Same shape repeats for `T31` (line 449, `from: "any-active"`, `to: "blocked"`) and for `T04`/`T15`/`T22`/`T30` in the `TRANSITIONS` array (lines 139, 243, 315, 396).
- `lib/state-machine.ts(544,14): error TS2339: Property 'push' does not exist on type 'readonly TransitionDefinition[]'.`

## Root cause
Commit `ac63f71 chore(phase-2): activate T04, T15, T22, T30, T31, T32 transitions`
added Phase 2 transitions that use non-canonical states (`"blocked"`, `"any-active"`)
for `from`/`to`. The `TransitionDefinition` type only permits values from the
13-name `TICKET_STATES` union. Two distinct mismatch patterns:

1. **Direct literal mismatch** (T04, T15, T22, T30 in the `TRANSITIONS` array):
   these transitions were added with `from: "blocked"` / `to: "blocked"` but
   `TicketState` does not include `"blocked"`.
2. **Synthetic transitions** (T31, T32 in `findTransitionById`):
   `from: "any-active"` / `to: "any-active"` are also non-canonical; the code
   casts via `as TransitionDefinition` which TS5 no longer accepts without an
   `unknown` intermediate.

Also a third distinct issue at line 544: `TRANSITIONS_BY_FROM.get(t.from)` returns
`readonly TransitionDefinition[] | undefined`, and `[...all, t]` then `.push()` is
called on the result, which TS rejects because the array is `readonly`.

The Phase 2 commit also violates ADR-0005: per the qa-e2e-dsf skill header,
T04/T15/T22/T30/T31/T32 are explicitly Phase-2-deferred and were never supposed
to be reachable in Phase 1.

## Why it matters
- `npm run typecheck` is part of CI. Build is broken on `master` HEAD.
- Downstream `dsf` runtime relies on these types; even `tsx bin/dsf.ts` may
  fail to load state-machine modules in some configurations.
- Blocks any QA E2E sweep that requires a green build.

## Evidence
- `npm run typecheck` baseline: `/tmp/qa-e2e-typecheck-baseline.txt` (34 errors).
- `lib/state-machine.ts` lines 139–145 (T04), 243–250 (T15), 315–322 (T22),
  396–402 (T30), 444–468 (T31/T32 synthetic), 540–545 (readonly push).
- `docs/spec.md` and ADR-0005 declare these transitions Phase-2-deferred.

## Fix direction (proposed)
Two viable paths. Pick one.

**A. Restore the Phase 1 fence (recommended).**
Revert `ac63f71` and re-add the deferred transitions behind a `phase2: true`
flag that the state-machine guard honors. Match ADR-0005.

**B. Loosen the type.**
Extend `TicketState` to include `"blocked"`, add a separate `SyntheticState`
union for `"any-active"`, and update `TransitionDefinition.from`/`to` to a
broader union. Bigger blast radius — touches every consumer of `TicketState`.

## Acceptance criteria
1. `npm run typecheck` exits 0 on a clean tree at this fix's commit.
2. `npm test` exits 0 (no new failures introduced).
3. The 17 errors in `lib/state-machine.ts` are gone.
4. T04/T15/T22/T30/T31/T32 remain Phase-2-deferred in the transition guard
   (no Phase 1 path can land in `blocked`, per ADR-0005).
