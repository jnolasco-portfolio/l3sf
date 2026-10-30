# The implement envelope has a third legal shape: the incomplete dispatch

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 1)

**Blocked by:** None

**What to build:** A dispatch that ends without a commit for a reason that is not a scope divergence can say so, in an envelope shape the schema accepts, and the audit trail records it as an incomplete dispatch rather than as a scope change.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`, ticket 04):** both of the dispatch's failed attempts exhausted the 40-step tool-loop budget with the implementation written to disk and no commit landed. Each then emitted an envelope with `commit_sha: null`, `scope_change: false`, `scope_change_reason: null`, and `proposed_state: "ready-for-ci"` — a combination the schema rejects:

```
implement_analysis must be mutually consistent: commit (scope_change=false) requires a
non-null git-SHA commit_sha and a null scope_change_reason; scope-change stop
(scope_change=true) requires a null commit_sha and a non-empty scope_change_reason
```

The dispatch refused, the paid work was unbound, and the ticket could not be re-dispatched without redoing it.

**Root shape:** the schema offers exactly two shapes, a landed commit or a scope change. "The dispatch ran out of budget" is neither. The fix that shipped for the refusal (ticket `implement-no-commit-envelope-pairing/01`) taught the model to report a budget exhaustion as `scope_change: true` with the exhaustion named in `scope_change_reason` — which makes the envelope legal but files an engine budget problem as a divergence from the approved scope. The human decision surface then offers "approve_scope_change" for a ticket whose scope was never wrong, and the audit trail reads `[scope_change: tool-loop budget exhausted]` for what is plainly a re-dispatch.

Three situations need three shapes. A landed commit is one. A divergence from the approved scope is the second. A dispatch that could not finish — the tool-loop budget ran out, a tool could not run here — is the third, and it is not a scope problem.

**Acceptance criteria:**

1. The implement analysis carries a third state. A dispatch that ended without a commit and whose reason is not a scope divergence reports it in a field of its own, distinct from `scope_change_reason`.
2. The three states are mutually exclusive and jointly exhaustive. Exactly one of: a commit landed; a scope divergence with its reason; an incomplete dispatch with its reason. The schema rejects every other combination, including the one the sweep produced.
3. A committed analysis carries no incomplete reason, and an incomplete analysis carries no scope-change reason and no commit.
4. The orchestrator accepts the incomplete shape on T12 and rejects it on T11.
5. The audit trail records an incomplete dispatch as an incomplete dispatch. The T12 reason line names the incomplete reason rather than the scope-change reason, so a reader can tell the two apart without reading the envelope.
6. The prompt states the three states and says which one a budget exhaustion or an unrunnable tool belongs to.
7. The corrective prompt names the third shape, so a parse-phase refusal can recover into it.
8. The mirror validator in `lib/implement-analysis.ts` and the builder that constructs an analysis agree with the schema.
9. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The human decision surface still offers the same options for both kinds of T12. The audit line distinguishes them, and the prompt tells the role to name the re-dispatch as the remedy, but the gate's menu is not narrowed by the envelope. Narrowing it is a separate change.
- The incomplete state does not carry a partial-work record. A dispatch that wrote files and then ran out of budget reports the exhaustion but not what it wrote. The work is still visible in the working tree.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `1342098` (fix(engine): the implement envelope has a third legal shape, the incomplete dispatch (implementation-ground-truth/02)). The acceptance criteria were verified against the current tree.
