# 04: Fold implement's audit-append instruction into a no-duplicate-heading rule

**What to build:** Implement's "Commit once" step tells the agent to stage the ticket body with "this commit's `## Audit` appendix", which the live agent read as a new heading and created a second `## Audit` block — the ticket parser then refuses every dispatch ("malformed '## Audit' section") and the ticket is bricked. State the target explicitly: this commit's audit note goes as event rows inside the ticket's existing single `## Audit` block; never add a second `## Audit` heading. Prompt-file edit only (writing-for-agents gate).

**Spec:** `.scratch/qa-e2e-2026-10-17/spec.md` (#01-family)

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `l3sf-implement.md` step 4 states: append audit note as event rows inside the existing single `## Audit` block; never create a second heading
- [x] The "(initial state + this commit's `## Audit` appendix)" phrasing is folded into the new rule
- [x] `npm test` passes (no schema/pin changes)
- [x] Live verify: the repaired ticket re-runs a dispatch round (CI/review) without the malformed-audit refusal

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `013d440` (fix(implement-prompt): no second ## Audit heading on ticket files). The acceptance criteria were verified against the current tree.
