# 03: Fix three test-file type errors so `tsc --noEmit` exits clean

**What to build:** `npm run typecheck` exits 0 after the production fix (ticket 02). Three test files carry type errors: an over-narrow stream generic, an `issues` dereference on the wrong union branch, and a `Repository` stub missing two interface methods.

**Blocked by:** 02 (the production error in the same tsc run).

**Status:** done

- [x] `tests/engine/langgraph/refine-prompt-context.test.ts`: the `ReadableStream` generic's `usage` accepts `{ total: number }` (not the literal `1`).
- [x] `tests/engine/langgraph/refine-prompt-context.test.ts:255`: the assertion message no longer dereferences `parsed.issues` on the `ok: true` branch.
- [x] `tests/engine/seams/repository.test.ts`: the `Repository` stub implements `branchExists` and `isAncestor`.
- [x] `tsc --noEmit` exits 0.
- [x] Both touched test files still pass.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
