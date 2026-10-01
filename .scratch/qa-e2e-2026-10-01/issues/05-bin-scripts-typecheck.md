# 05: Fix `bin/*.ts` script typecheck errors

**What to build:** `npm run typecheck` exits 0 against `bin/dsf-bug-report.ts`,
`bin/dsf-cassette.ts`, `bin/dsf-coverage.ts`, and `bin/dsf-snapshot.ts`.

**Blocked by:** 04 (likely shares the same type drift root causes).

**Status:** ready-for-agent

- [ ] Acceptance criterion 1: `npm run typecheck` no longer reports any errors in `bin/*.ts`.
- [ ] Acceptance criterion 2: Each script can be invoked via `tsx bin/<name>.ts` without a TypeScript load-time error.
- [ ] Acceptance criterion 3: `npm test` exits 0.
