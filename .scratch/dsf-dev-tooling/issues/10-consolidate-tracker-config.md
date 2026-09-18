# 10: Consolidate tracker-config parsers into `lib/tracker-config.ts`

**What to build:** Move `parseTrackerKind` and `parsePRsFlag` from `lib/orchestrator-intake.ts`, and `hasValidTrackerTitle` from `lib/boot-check.ts`, into a new `lib/tracker-config.ts`. The three parsers all read the same source (`docs/agents/issue-tracker.md`) and produce typed projections of its contents; consolidating them applies the "one concept = one file" convention. Behaviour is unchanged; tests pass unchanged; `runProductionIntake` keeps the same intake surface.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] New file `lib/tracker-config.ts` with `TrackerKind`, `parseTrackerKind`, `parsePRsFlag`, and `hasValidTrackerTitle`; signatures identical to the prior implementations
- [x] `lib/orchestrator-intake.ts` — `parseTrackerKind`, `parsePRsFlag`, and the `TrackerKind` type removed; imports updated to point at `lib/tracker-config.ts` (with `TrackerKind` re-exported for backward compatibility)
- [x] `lib/boot-check.ts` — `hasValidTrackerTitle` removed; imports updated to point at `lib/tracker-config.ts`
- [x] `lib/intake-fetch.ts` — `TrackerKind` import source updated from `./orchestrator-intake.ts` to `./tracker-config.ts`
- [x] `tests/orchestrator-intake.test.ts` — parser unit tests (`parseTrackerKind`, `parsePRsFlag`) removed (4 tests); corresponding imports removed
- [x] `tests/tracker-config.test.ts` — new test file with 8 unit tests: `parseTrackerKind` (2 cases: `'local'`, `'other'`), `parsePRsFlag` (3 cases: yes/no/null), `hasValidTrackerTitle` (3 cases: well-formed, missing, wrong heading level)
- [x] `tests/boot-check.test.ts` — no changes needed (it tests `evaluateBoot`, not `hasValidTrackerTitle` directly)
- [x] `tests/boot-check-cli.test.ts` — no changes needed (does not import the relocated parsers)
- [x] `package.json` — `npm test` lists `tests/tracker-config.test.ts`
- [x] `npm test` — 525 pass, 0 fail (was 521; net +4 from the new test file minus the four relocated tests)
- [x] `npm run typecheck` — clean
- [x] No behaviour change: every relocated test asserts the same expected values as before

## Why this is a refactor, not a redesign

The three parsers do not change behaviour. They keep their current implementations byte-for-byte; only the file they live in changes. The signatures stay identical. The runtime carrier (`lib/intake-runtime.ts:runProductionIntake`) does not change at all — it consumes `parseTrackerKind`'s output via `lib/orchestrator-intake.ts:TrackerKind`, which is re-exported.

## Why now

Per ticket 09 §"Q6". The handoff (`/tmp/dsf-handoff-2026-09-17.md`) flagged this as the Q6 candidate; the consensus answer is to consolidate.

## Scope boundaries

- No edits to the orchestrator prompt, the DSF-runtime skills, or any `docs/adr/` file.
- No edits to `lib/state-machine.ts`, `lib/audit-log.ts`, `lib/agent-result.ts`, or any Sub-agent typed-block validator.
- No new public API. All three parsers are already used by internal code (`lib/boot-check.ts`, `lib/orchestrator-intake.ts`, `lib/boot-check-cli.ts`); the refactor only relocates them.

## How to verify

1. `ls lib/tracker-config.ts` — confirm the new file exists.
2. `grep -nE "function (parseTrackerKind|parsePRsFlag|hasValidTrackerTitle)" lib/*.ts` — confirm all three function definitions live in `lib/tracker-config.ts`.
3. `grep -nE "(parseTrackerKind|parsePRsFlag|hasValidTrackerTitle)" lib/*.ts` — confirm the only callers import from `lib/tracker-config.ts`.
4. `npm test` — 521 → 522+ tests (the new test file, if created); all green.
5. `npm run typecheck` — clean.

## Follow-ups parked

- F1 — If `lib/tracker-config.ts` grows beyond three parsers (e.g. once a Q5 reconciliation step lands), consider splitting the file again along the "read-config / parse-config / validate-config" boundary. Today this is overkill.
- F2 — The orchestrator prompt references `parseTrackerKind` indirectly through `lib/orchestrator-intake.ts:TrackerKind`; if `TrackerKind` is re-exported from `lib/tracker-config.ts`, update the prompt to point at the new file.
