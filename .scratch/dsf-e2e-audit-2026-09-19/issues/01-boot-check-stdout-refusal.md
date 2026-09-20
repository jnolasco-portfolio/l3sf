# 01: `dsf boot-check` writes refusal JSON to stdout, breaking the canonical stderr contract

`dsf boot-check` writes its refusal JSON to **stdout** and a human-readable summary to **stderr**. Every other `dsf` verb writes refusal JSON to **stderr** via the shared `writeRefusal` helper (`lib/engine/ticket-index.ts:142-147`). The smoke test, the E2E driver, and every external consumer parse stderr for refusal JSON — `boot-check` is the lone outlier.

**Found during E2E on 2026-09-19** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase A). The bug report at `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/01-boot-check-stdout.md` has the reproducer, observed vs expected, and the source location (`lib/engine/verbs/boot-check.ts:41-46`).

**What to build:** rewrite the refusal path in `lib/engine/verbs/boot-check.ts` to use `writeRefusal(args.stderr, ...)` (matching every other verb), keep the success-path `{"kind":"ready"}` on stdout (the only consumer that reads stdout is `tests/boot-check-cli.test.ts`), and add a regression test that asserts the refusal JSON parses from stderr.

**Blocked by:** None (independent fix).

**Status:** done

**Commit:** `8e38fa5` fix(boot-check): write refusal JSON to stderr, success to stdout

- [x] `lib/engine/verbs/boot-check.ts` refusal path uses `writeRefusal(args.stderr, ...)`; success path emits `{"kind":"ready"}` to stdout.
- [x] New regression test under `tests/engine/verbs/boot-check.test.ts` parses refusal JSON from stderr and asserts the contract.
- [x] Smoke test (`tests/smoke/full-workflow-smoke.test.ts`) still parses boot-check correctly if it depends on the stdout stream (it currently does not — confirm).
- [x] Bug-report file `bug-reports/01-boot-check-stdout.md` referenced from the PR description.

## Audit

