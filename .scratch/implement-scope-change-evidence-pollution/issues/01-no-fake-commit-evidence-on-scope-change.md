# Implement subgraph must not fabricate `commit-abc1234` evidence refs on commit-less (scope-change) envelopes

**Status:** done

**What to build:** guard the post-parse evidence-ref enrichment in `lib/engine/langgraph/subgraphs/implement.ts` (`toolLoopNode`, "Live post-parse enrichment" block, lines ~60-74) so a fabricated `commit-abc1234` reference is never written. Injection only happens when `implement_analysis.commit_sha` is a real git sha (the enrichment's stated purpose: join `artifact_id` back to the SHA). Otherwise leave `evidence_refs` untouched (empty stays empty). Plus two tests in `tests/engine/langgraph/implement.test.ts`.

**Live evidence (sweep qa-e2e-quick-2026-10-19-rerun, Ling corridor 2026-10-20):** every T12 scope-change envelope the Implement agent emitted without evidence_refs (dispatches 4-8 of the corridor) got `evidence_refs: [{artifact_id: "commit-abc1234"}]` injected by the Engine and recorded into the ticket `## Audit` with `evidence_refs: [{"artifact_id":"commit-abc1234"}]` — a commit that does not exist (spawn HEAD `b88dd5f`). The fabricated reference then recurs in the audit context the next dispatch reads; later envelopes re-emit `commit-abc1234` as their own evidence. The fake sha is a self-reinforcing contaminator planted by the Engine, not by the model.

**Failure shown by the code:** the enrichment comment says its purpose is joining an implement commit artifact back to the SHA — but the fallback branch invents `"abc1234"` for any envelope lacking both a valid sha and evidence refs, which in practice is exactly the T12 scope-change path where no commit exists.

**Acceptance criteria:**
1. In `lib/engine/langgraph/subgraphs/implement.ts`, the enrichment injects `{artifact_id: "commit-<sha>"}` only when `implement_analysis.commit_sha` passes the existing `^[a-f0-9]{7,40}$i` check. No `"abc1234"` literal remains in the file.
2. A scope-change envelope (`implement_analysis.scope_change: true`, no `commit_sha`, empty `evidence_refs`) emits with an empty `evidence_refs` — the sub-graph does not inject any fake commit reference. New test in `tests/engine/langgraph/implement.test.ts`.
3. A commit-bearing envelope with empty `evidence_refs` still gets `{artifact_id: "commit-<real-sha>"}` injected (existing behavior preserved, now pinned by a second assert). New test in the same file.
4. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (`lib/engine/langgraph/subgraphs/`) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). Do not touch the flat-arm schema or the audit-writer.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `3cf856b` (fix(engine): never fabricate commit evidence refs on commit-less envelopes (implement-scope-change-evidence-pollution/01)). The acceptance criteria were verified against the current tree.
