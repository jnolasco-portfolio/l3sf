# Bug report 06 — implement envelopes re-quote prior dispatches' findings as their own state

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (Ling/Ornith corridor), 2026-10-20
**Severity:** medium-high (landed implementation work was discarded at envelope composition; the ticket looped)
**Status:** FIXED+MERGED — fix `948a49f`, merge `b737b10` (`implement-audit-recall-freshness/01`, gates 1700/1700, two-axis review clean after fold-ins)

## What happened

The implement dispatch reads the ticket's `## Audit` as context. Across four consecutive dispatches the agent treated prior dispatches' failure reasons as its own current state:

- dispatch 5 re-quoted dispatch 4's confabulated scope_change (`@injected/express not resolved by l3sf-research`, a package present nowhere on disk) verbatim, including its fake evidence sha.
- dispatch 7 verified mid-loop that the dispatch-6 blocker was already resolved (`"type": "module"` is set — the agent's own words), then emitted dispatch 6's stale T12 reason with a fabricated `operation_id: "placeholder"`.

## Fix

One anchor sentence in `lib/engine/langgraph/prompts/l3sf-implement.md` at the audit-context read site: audit events from before this dispatch's spawn are prior dispatches' findings (possibly other models) — history, not current state; envelope claims are re-verified against the current tree and this dispatch's own tool transcript; a blocker that no longer reproduces does not justify stopping. The audit's `spec_version` and `Resolved Libraries:` pins stay binding (carve-out added in review).

Four-assert source pin in `tests/agent-frontmatter-audit.test.ts`.
