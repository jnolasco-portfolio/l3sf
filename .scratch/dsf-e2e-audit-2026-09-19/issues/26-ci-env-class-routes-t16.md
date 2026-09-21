# 26: CI environment-class failures (TS2307, MODULE_NOT_FOUND, missing @types) route to T16 (human-decision), not T14 (retry)

`classifyCiSteps` routes to `infrastructure` (T16) only when a CI step
fails to spawn (`exit_code === null`) or returns exit 127 with
`command not found`. A spawned step that exits 2 with
`error TS2307: Cannot find module 'X'` (the canonical "node_modules
missing" failure) instead routes to `firstFailing.kind =
"static-analysis"` → T14 (retry). The Implement Sub-agent cannot fix a
missing dependency — the DSF gate blocks `npm install` — so the ticket
loops indefinitely. The run17 implement stderr ("node_modules is not
installed; the DSF gate blocks npm install commands") is the canonical
case.

**Found during E2E 2026-09-21 (run17/18).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/26-ci-env-class-routes-t16.md`.

**What to change:**

- `lib/ci-classification.ts` — `ENV_CLASS_PATTERNS` table + override in
  `classifyCiSteps` that routes T16 before falling through to
  `firstFailing.kind`.
- `tests/ci-classification.test.ts` — 6 regression tests covering TS2307,
  TS2688, MODULE_NOT_FOUND, stdout matches, T16 routing, and the
  negative case (TS2322 still routes T14).

**Blocked by:** None.

**Status:** done

- [x] `ENV_CLASS_PATTERNS` table + override.
- [x] 6 regression tests.
- [x] tsc clean; full suite green.
