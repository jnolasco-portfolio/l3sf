# 03: Fix `dsf boot-check` refusal output stream

**What to build:** The `dsf boot-check` command will output refusal JSON to `stderr` and success JSON to `stdout`, adhering to the standard error contract for all `dsf` verbs.

**Blocked by:** None (can start immediately)

Status: done

- [x] Refusal path uses `writeRefusal(args.stderr, ...)` instead of writing to stdout
- [x] Success path still emits `{"kind":"ready"}` to stdout
- [x] Regression test asserts refusal JSON parses from stderr
- [x] Smoke test still parses boot-check correctly

**Commit:** `8e38fa5` fix(boot-check): write refusal JSON to stderr, success to stdout

## Audit
