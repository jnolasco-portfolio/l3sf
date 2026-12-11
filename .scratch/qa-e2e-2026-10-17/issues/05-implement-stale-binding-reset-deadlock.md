# 05: Add the T14-reset binding-refresh carve-out to implement's commit rules

**What to build:** When the implementation is already in HEAD but the ticket's last T11 binding names an older commit (T14 reset corridor), implement replies `scope_change=true` (T12) and the iterate gate loops the same answer — a permanent deadlock, because review refuses on the stale binding and implement never produces a fresh commit. State the rule's boundary: per-dispatch, the implementation lands in exactly one commit; when the implementation is already in HEAD but the binding is stale, stage and amend the implementation commit with the audit note so the binding matches HEAD. A binding refresh is neither a scope change nor a no-changes envelope.

**Spec:** `.scratch/qa-e2e-2026-10-17/spec.md` (#01-family)

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `l3sf-implement.md` "Commit once" / "Never make more than one commit" carry the per-dispatch boundary and the binding-refresh carve-out (stage + amend with the audit note)
- [x] The `scope_change` description no longer implies the no-changes answer is the only honest answer
- [x] `npm test` passes (no schema/pin changes)
- [x] Live verify: a ticket deadlocked at `awaiting-human-decision` loops T24 → implement → a fresh T11 binding equal to HEAD → review runs

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `2bd962f` (fix(implement-prompt): binding-refresh carve-out for the T14 reset corridor). The acceptance criteria were verified against the current tree.
