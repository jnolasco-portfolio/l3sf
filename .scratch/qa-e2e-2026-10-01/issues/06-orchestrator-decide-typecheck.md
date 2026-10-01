# 06: Fix `lib/orchestrator-decide.ts` typecheck errors

**What to build:** `npm run typecheck` exits 0 against
`lib/orchestrator-decide.ts`.

**Blocked by:** 04 (likely shares the type drift root cause).

**Status:** ready-for-agent

- [ ] Acceptance criterion 1: `npm run typecheck` no longer reports any errors in `lib/orchestrator-decide.ts`.
- [ ] Acceptance criterion 2: The orchestrator's decide path remains functionally equivalent (a test asserts the same decision for a known input).
- [ ] Acceptance criterion 3: `npm test` exits 0.
