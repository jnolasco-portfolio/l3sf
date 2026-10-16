# 04: Make `dsf_refine` propagate `BraveSearchUnavailableError`

**What to build:** When the policy gate allows `web_search` but the brave seam cannot authenticate, `runRefine` propagates the typed `BraveSearchUnavailableError` instead of swallowing it and writing a degraded `spec.md`. The existing MCP mapping in `lib/mcp/server.ts:callErrorToResult` then returns a `BraveSearchUnavailable` error envelope.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] `lib/spec-workflow/refine.ts`: the brave search call's `try/catch` no longer swallows `BraveSearchUnavailableError`; the error propagates. Non-`BraveSearchUnavailable` errors are still re-thrown, and the `webSearches` counter still increments only on success.
- [ ] `tests/spec-workflow/refine.test.ts`: a test with an allow-`web_search` gate and a brave client that throws asserts `runRefine` rejects with `BraveSearchUnavailableError` and writes no `spec.md`.
- [ ] `tests/mcp/server.test.ts`: a test asserts the `dsf_refine` tool call returns `{ error: "BraveSearchUnavailable" }` (isError) and writes no `spec.md`.
- [ ] `npx tsx --test tests/spec-workflow/refine.test.ts tests/mcp/server.test.ts` passes.
- [ ] `tsc --noEmit` exits 0 and the full suite stays green.
