# Bug report 11 — implement prompt never pinned the T11 envelope invariants the schema enforces

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (ticket 03), 2026-10-20
**Severity:** medium-high (a complete, correct envelope refused on one guessable field; the corridor could not bind the commit)
**Status:** FIXED+MERGED — fix `67531c2`, merge `80ea419` (`implement-t11-envelope-invariants/01`, gates 1711/1711, two-axis review clean after six fold-ins)

## What happened

With the bug-10 diagnostics live, the refusal finally named the defect: the envelope's **only** schema violation was `"scope_change_reason": ""` where `ImplementAnalysisSchema` requires `null` for a commit-bearing T11. Everything else was right (commit `3a9b053`, 10/10 tests green, four files changed, the frame fields pinned). The prompt pinned `commit_sha` and the `scope_change: true` shape, but never said the reason field is `null` on T11 — the model guessed `""`.

The same sweep showed the ticket accumulating four implementation commits across re-dispatches: the one-commit rule read "Per dispatch, the implementation lands in exactly one commit".

## Fix

- `## Envelope rules` pins the T11 pairing: `scope_change` is `false` and `scope_change_reason` is `null` (an empty string is not `null`); the T12 shape stays in the existing `scope_change` bullet.
- The one-commit rule reads per ticket, with the re-dispatch case pointing at the binding-refresh rule; the Per-call directive's `create_commit` step carries the matching skip.
- The corrective prompt re-pins `scope_change_reason` next to `commit_sha` (the live failure was a parse-phase refusal, where the corrective re-emit is the last chance).

Two source pins in `tests/agent-frontmatter-audit.test.ts`.
