# 01: Restore Phase 1 fence on `lib/state-machine.ts`; defer T04/T15/T22/T30/T31/T32

**What to build:** `npm run typecheck` exits 0 against `lib/state-machine.ts`,
and the four Phase-2 `blocked`/`any-active` transitions (T04, T15, T22, T30,
T31, T32) remain unreachable in Phase 1 per ADR-0005. The state-machine
table can still describe them, but they must not satisfy the Phase 1 guard.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Acceptance criterion 1: `npm run typecheck` exits 0 against a clean tree at this fix's commit.
- [ ] Acceptance criterion 2: T04, T15, T22, T30, T30 still appear in the `TRANSITIONS` table (or are removed) and carry `phase1: false`. The state-machine guard rejects any transition with `from: "blocked"` or `to: "blocked"` under `phase1: true`.
- [ ] Acceptance criterion 3: T31 and T32 (synthetic `any-active` transitions) are gated behind a flag or moved out of `TRANSITIONS` so their `from`/`to` literals do not collide with the `TicketState` union.
- [ ] Acceptance criterion 4: `lib/state-machine.ts(544,14)` no longer calls `.push()` on a `readonly` array. Use `Map.set(t.from, [...all, t])` instead.
- [ ] Acceptance criterion 5: `npm test` passes (no regressions introduced).
- [ ] Acceptance criterion 6: A test asserts that no Phase 1 transition can land in `blocked` from a non-`blocked` state.
