# 01: Refuse to write a spec when the ticket carries no lift surface

**What to build:** `l3sf-refine` writes a full spec for any ticket at `ready-to-spec`, including one whose body carries neither a `## Spec` block nor a `**Source:**` pointer. The role's own procedure (`lib/engine/langgraph/prompts/l3sf-refine.md`, step 2) says to propose `needs-info` (T07) when neither surface is present, but the rule lives only in prompt prose: nothing in the engine checks that a lift surface existed, and `lib/orchestrator-decide.ts` accepts a T06 envelope whenever `refine_analysis` is populated. Make the absence of a lift surface an engine-level precondition on T06, so the live path reaches T07 the way the deterministic matrix already does. See `.scratch/qa-e2e-2026-12-11/bug-reports/01-refine-applies-t06-without-a-lift-surface.md`.

**Where:** `lib/engine/verbs/dispatch.ts` (the refine dispatch path), `lib/engine/langgraph/prompts/l3sf-refine.md` (the procedure step), `lib/orchestrator-decide.ts` (the T06 acceptance rule).

**Source:** `.scratch/qa-e2e-2026-12-11/bug-reports/01-refine-applies-t06-without-a-lift-surface.md`

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] A ticket at `ready-to-spec` whose body has no `## Spec` block and no `**Source:**` field does not reach `spec-awaiting-human`; it lands at `needs-info` through T07.
- [ ] The T07 envelope's `reason` names the missing surface (which of the two lift paths was absent), so the audit records why the spec was not written.
- [ ] The refusal is engine-level, not prompt-level: a refine envelope that claims `spec-awaiting-human` for a ticket with no lift surface is rejected by the decision layer with a stated reason, the same way a stale `current_state_observed` is rejected.
- [ ] The prompt's procedure step 2 and the engine precondition state the same rule in the same terms, so the role and the engine cannot disagree about which path applies.
- [ ] A ticket whose body has a `## Spec` block, and a ticket whose body has a `**Source:**` pointer, both still reach T06 unchanged.
- [ ] A regression test in `tests/` covers the no-lift-surface case through the CLI seam and fails against the current tree.
- [ ] `npm run typecheck` and `npm test` pass with 0 failures.

## Audit
