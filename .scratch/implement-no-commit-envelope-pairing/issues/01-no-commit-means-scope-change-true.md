# Implement prompt: a dispatch that landed no commit must say `scope_change: true` — the schema has no other way to say it

**Status:** done

**What to build:** one fold-in in the `## Envelope rules` section of `lib/engine/langgraph/prompts/l3sf-implement.md`, next to the existing T11 pairing rule, plus a source pin in `tests/agent-frontmatter-audit.test.ts`.

**Live evidence (sweep qa-e2e-quick-2026-10-20-ling, ticket 04, two implement dispatches):** both dispatches ran out of tool-loop budget (40 steps) without landing a commit. Each then emitted an envelope with `scope_change: false` and a null `commit_sha` — a combination the schema's refine forbids (`scope_change === false` requires a non-null git-SHA `commit_sha` and a null `scope_change_reason`). The refusal named it precisely: `implement_analysis must be mutually consistent: commit (scope_change=false) requires a non-null git-SHA commit_sha and a null scope_change_reason`. The model was forced into an unrepresentable shape: "no commit landed and no scope divergence" has no legal envelope, so it guessed the nearest field combination and the parse refused.

**Root shape:** the prompt pins the T11 pairing (bug 11) and the T12 shape, but never states the coupling that makes the pair legal — `scope_change: false` means "a commit landed"; a dispatch that landed no commit must report `scope_change: true` with the reason, even when the reason is "the work did not fit in this dispatch's budget" rather than a spec divergence.

**Prompt fix (writing-for-agents):** state the coupling in one sentence at the existing T11 pairing rule — `scope_change: false` asserts a landed commit, so a dispatch that landed none reports `scope_change: true` with the reason **and the T12 frame** (`status: "human_decision_required"`, `proposed_state: "awaiting-human-decision"`, `commit_sha: null`). The no-changes list in the adjacent bullet must stay consistent with it: a hard stop inside the dispatch (an exhausted tool-loop budget, a tool that cannot run here) is a sanctioned no-changes case whose reason names the actual cause, and the human remedy is a re-dispatch (`iterate`), not `approve_scope_change` (which would re-spec a ticket that was never out of scope and discard the paid work). The corrective prompt ties a null `commit_sha` to `scope_change: true` in one clause. One insertion site per rule; do not restate the pairing in the hard rules.

**Acceptance criteria:**
1. The Envelope-rules pairing rule states that `scope_change: false` asserts a landed commit, and that a dispatch which landed no commit reports `scope_change: true` with a reason **and the T12 frame** (`status: "human_decision_required"`, `proposed_state: "awaiting-human-decision"`, `commit_sha: null`).
2. The adjacent no-changes list sanctions the hard-stop case (exhausted tool-loop budget, a tool that cannot run here), states that the reason names the actual cause, and names the human remedy (a re-dispatch via `iterate`, not `approve_scope_change`) — the two bullets must not contradict each other.
3. The corrective prompt ties a null `commit_sha` to `scope_change: true` in one clause.
4. One source-pin test in `tests/agent-frontmatter-audit.test.ts` (anchored on stable identifiers, sibling pin style).
5. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (prompt file) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). One insertion site; prune adjacent text that contradicts it.

**Related, recorded but not in scope:** the 40-step ceiling (`STEP_CEILING` in `lib/engine/langgraph/typed-tool-loop.ts`) is the binding constraint for a server-side ticket — dispatch 2 reached a working `src/server.ts` and failing tests at step 39 and died one step before the commit. Raising the ceiling is a policy decision; the sweep's remedy is the paid-work re-dispatch, which is what the corridor used.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `0494520` (fix(prompts): scope_change false asserts a landed commit (implement-no-commit-envelope-pairing/01)). The acceptance criteria were verified against the current tree.
