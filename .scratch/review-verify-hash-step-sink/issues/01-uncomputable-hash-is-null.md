# Review and Verify prompts: a hash the role cannot compute must be `null`, not a step-budget sink

**Status:** done

**What to build:** two fold-ins — one in `lib/engine/langgraph/prompts/l3sf-verify.md` (step 4, `dependency_lock_hash`) and one in `lib/engine/langgraph/prompts/l3sf-review.md` (`content_sha256`) — stating that when the environment cannot compute the hash, the field is `null` (or the artifact records that the hash is unavailable) and the role must not spend steps trying. Source pins in `tests/agent-frontmatter-audit.test.ts`.

**Live evidence (sweep qa-e2e-quick-2026-10-19-rerun, ticket 03, 2026-10-20):**
- Verify dispatch: step 8 — "All 10 tests pass (AC-1 through AC-7 all exercised)" — the criteria WERE exercised. Steps 9-13+ then burned on computing the lockfile `sha256sum` ("The shell is mangling the inline quotes… I can't write files (read-only)… The environment block is secondary"). The role has no hashing tool; the `run_tests` tool's argument handling mangled every inline attempt, and the run hit the 40-step ceiling. The final envelope then claimed `result: "passed"` with a criterion not marked `passed` and the orchestrator refused it (`verification cannot pass if any criterion is failed, unverified, or blocked`).
- Review dispatch: the review agent hit the same wall — "no hashing tool is wired in this run, so I cannot compute a genuine `content_sha256` — I'll mark that field transparently rather than fabricate a hash" (honest, but it still spent steps on the attempt).

The prompts currently say "the `sha256sum` of the project lockfile, or `null` when none exists" (verify) and `"<sha256 of the review report>"` (review) — neither tells the role that an un-computable hash is a `null` case, and neither says the role must not spend steps on it.

**Prompt fix (writing-for-agents):** state the target behavior at each site — a hash the environment cannot compute is `null` (verify) / recorded as unavailable (review), and the role proceeds to the criteria or the findings without spending steps on it. No new section; fold into the existing step/bullet; no duplicated rule across the two prompts (one sentence each, since they are different envelopes and different roles).

**Acceptance criteria:**
1. `l3sf-verify.md` step 4 says the lockfile hash is `null` when the environment cannot compute it and that the role proceeds without spending steps on it; the same sentence covers the write-up artifact's `content_sha256`.
2. `l3sf-review.md` says the review artifact ships inline (`content`) with `content_sha256` omitted when the digest cannot be computed, and the review proceeds without spending steps on it. The artifact schema accepts a digest only as a non-empty string — the prompt must not offer `null`, which the schema rejects.
3. The output-contract examples in both prompts show the hash-free form (`"dependency_lock_hash": null`, the inline `content` artifact) — examples are what the role imitates.
4. One source-pin test per prompt in `tests/agent-frontmatter-audit.test.ts` (anchored on stable identifiers, sibling pin style), including the example-shape assertions.
5. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (prompt files) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). One fold-in per file; prune adjacent text that contradicts them.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `75cadeb` (fix(prompts): un-computable hashes are null cases, not step sinks (review-verify-hash-step-sink/01)). The acceptance criteria were verified against the current tree.
