# Implement prompt: prior-dispatch audit context must be treated as history, verified against the current tree

**Status:** done

**What to build:** one anchor rule in `lib/engine/langgraph/prompts/l3sf-implement.md`, at the site that introduces the audit context (line 15, "`ticket_path`... Read it for the Status, the request body, the audit context"), and a source-pin regression in `tests/agent-frontmatter-audit.test.ts`. Do not widen scope: no schema changes, no subgraph changes, no engineering changes to recall machinery.

**Live evidence (sweep qa-e2e-quick-2026-10-19-rerun, Ling corridor 2026-10-20):**
- dispatch 5 (Ornith) re-quoted dispatch 4's confabulated scope_change (`@injected/express not resolved by l3sf-research`) verbatim, including its fake `evidence_refs` sha, in a fresh envelope whose tool transcript showed no such condition.
- dispatch 7 (Ornith) verified mid-loop that the dispatch-6 blocker was already resolved (`"type": "module"` is already set — the agent's own write_todo said "the prior blocker is resolved"), yet the emitted envelope still carried dispatch-6's stale T12 reason and a fabricated `operation_id: "placeholder"`.

**Failure mode:** the implement sub-graph composes its envelope from a context that includes the ticket's `## Audit` tail (prior transitions, rejections, scope-change reasons from earlier dispatches — some by other models). Models read those reasons as their own current state and re-emit them: stale confabulations recycle across corrective retries, and genuine blockers keep being re-proposed after the orchestrator already removed them. The sweep burned 4 dispatches reproducing this.

**Prompt fix (writing-for-agents):** one sentence at the audit-context read site, no new section: audit events older than this dispatch's spawn describe *other* dispatches' findings (possibly other models) — treat them as history, not as current state; when composing the envelope, every `scope_change_reason` and blocker claim must be re-verified against the current tree and this dispatch's own tool transcript, and a previously-claimed blocker that no longer reproduces does not justify stopping. State the positive behavior ("verify against the current tree before proposing scope change"), avoid prohibitions beyond the hard guardrail, and fold into the existing numbered flow at that site rather than adding a new section.

**Acceptance criteria:**
1. `lib/engine/langgraph/prompts/l3sf-implement.md` line-15 area carries the freshness rule: prior-dispatch audit events are history; envelope claims (scope_change, blockers) must be re-verified against the current tree and this dispatch's transcript. No duplicated statement elsewhere in the file (single home).
2. `tests/agent-frontmatter-audit.test.ts` gains one source-pin assert that `lib/engine/langgraph/prompts/l3sf-implement.md` contains the freshness rule (anchored on stable identifiers like `prior dispatch` / `audit` / `current tree` — same pin style as the implement frame-contract asserts).
3. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** prompt file is heavy scope (upstream implement flow: this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). Keep the fix to the one insertion site; prune any adjacent text that contradicts it.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `948a49f` (fix(prompts): implement treats prior-dispatch audit as history, re-verifies claims (implement-audit-recall-freshness/01)). The acceptance criteria were verified against the current tree.
