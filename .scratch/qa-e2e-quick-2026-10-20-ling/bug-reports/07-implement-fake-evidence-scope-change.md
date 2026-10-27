# Bug report 07 — implement subgraph fabricates `commit-abc1234` evidence refs on scope-change envelopes

**Sweep:** `qa-e2e-quick-2026-10-19-rerun` (Ling corridor), 2026-10-20
**Severity:** medium-high (Engine plants a fake commit reference into the ticket `## Audit`; later dispatches adopt it and re-emit it)
**Status:** FIXED+MERGED — fix `3cf856b`, merge `e2788b9` (`implement-scope-change-evidence-pollution/01`, gates 1702/1702, two-axis review clean)

## What happened

Every T12 scope-change envelope the corridor's Implement agent emitted without `evidence_refs` got `evidence_refs: [{"artifact_id": "commit-abc1234"}]` **injected by the Engine** and recorded into the ticket `## Audit`, pointing at a commit that does not exist (spawn-time HEAD `b88dd5f`). Later dispatches read the audit and re-adopted the fake sha in their own envelopes.

Root cause: `lib/engine/langgraph/subgraphs/implement.ts` `toolLoopNode` "Live post-parse enrichment" — the fallback branch invented `"abc1234"` for any envelope lacking a valid sha *and* evidence refs, which is precisely the commit-less T12 path.

## Fix

Enrichment only injects when `implement_analysis.commit_sha` passes the `^[a-f0-9]{7,40}$i` check; commit-less envelopes emit with empty `evidence_refs` (honest: T12 `TRANSITION_POLICY.requiresEvidence === false`). Regression pins: scope-change envelope → empty refs; commit-bearing envelope → real `commit-<sha>` join. `abc1234` literal removed from code.

Two-axis review: clean (nits on ticket letter vs comment literal, dead-in-practice defensive regex — both deliberately non-blocking).
