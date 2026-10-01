# 04: Update stale type usages in test files

**What to build:** `npm run typecheck` exits 0 against the test files
`tests/phase-2-integration.test.ts`, `tests/engine/langgraph/review.test.ts`,
`tests/engine/seams/github-tracker-t10.test.ts`, and
`tests/state-machine.test.ts`. Tests describe real, deterministic behavior.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Acceptance criterion 1: `tests/phase-2-integration.test.ts` awaits the parser where it currently receives a Promise. Audit event literals of `"note"` either become a real event kind (extended in the canonical union) or are replaced with a canonical event type.
- [ ] Acceptance criterion 2: `tests/engine/langgraph/review.test.ts(356,87)` narrows the `ValidationResult` discriminated union before reading `.issues`.
- [ ] Acceptance criterion 3: `tests/engine/seams/github-tracker-t10.test.ts(413,...)` asserts the actual response shape, or the production code is updated to match the test's expected shape.
- [ ] Acceptance criterion 4: `tests/state-machine.test.ts(167,16)` guards against `null`.
- [ ] Acceptance criterion 5: `npm run typecheck` exits 0.
- [ ] Acceptance criterion 6: `npm test` exits 0.
