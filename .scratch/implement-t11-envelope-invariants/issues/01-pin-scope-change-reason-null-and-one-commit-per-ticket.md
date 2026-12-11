# Implement prompt: pin the T11 envelope invariants the schema enforces but the prompt never states

**Status:** done

**What to build:** two fold-ins in `lib/engine/langgraph/prompts/l3sf-implement.md`, plus source pins in `tests/agent-frontmatter-audit.test.ts`.

1. **`scope_change_reason` is `null` on T11.** The `ImplementAnalysisSchema` refine requires `scope_change: false` to pair with a non-null `commit_sha` AND a `null` `scope_change_reason`. The prompt's Envelope rules pin `commit_sha` (null on T12, the SHA on T11) and the `scope_change: true` shape, but never say that the reason field is `null` on a commit. Live evidence (sweep qa-e2e-quick-2026-10-19-rerun, ticket 03): the model emitted `"scope_change_reason": ""` — the one and only schema violation in an otherwise complete envelope — and the dispatch refused with `ENVELOPE_PARSE_FAILED` even though the implementation was committed and the suite green (10/10). The refusal now shows the offending field thanks to `envelope-parse-failure-diagnostics/01`: `implement_analysis must be mutually consistent: commit (scope_change=false) requires a non-null git-SHA commit_sha and a null scope_change_reason`.
2. **One commit per ticket, not per dispatch.** The prompt says "**Never make more than one commit.** Per dispatch, the implementation lands in exactly one commit" — the "per dispatch" reading lets a re-dispatched ticket add a second implementation commit. Live evidence (same sweep): the ticket accumulated three implementation commits across re-dispatches (`a2d0545`, `019de7a`, `3a9b053`) instead of amending the existing one. The prompt already carries the binding-refresh rule (amend so the SHA equals HEAD); state the ticket-level invariant next to it: the ticket's implementation lands in exactly one commit, and a re-dispatch that finds the implementation already in HEAD amends that commit rather than adding another.

**Acceptance criteria:**
1. `## Envelope rules` states the T11 pairing: `scope_change` is `false` and `scope_change_reason` is `null` (an empty string is not `null`); the T12 shape stays in the existing `scope_change` bullet (single home, no fourth restatement of the T12 requirement). The Per-call directive's `create_commit` step carries the re-dispatch skip (amend, do not add a commit), and the corrective prompt re-pins `scope_change_reason` alongside `commit_sha`.
2. The "Never make more than one commit" rule reads as one commit per ticket, with the re-dispatch case pointing at the existing binding-refresh rule (amend the commit already in HEAD, don't add another) and the Per-call directive's commit step carrying the matching skip.
3. Source pins in `tests/agent-frontmatter-audit.test.ts` for both statements (anchored on stable identifiers, sibling pin style).
4. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (prompt file) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). One insertion site per rule; prune adjacent text that contradicts them.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `67531c2` (fix(prompts): implement pins scope_change_reason null on T11 and one commit per ticket (implement-t11-envelope-invariants/01)). The acceptance criteria were verified against the current tree.
