# The verify role must not cite the audit's inherited artifact ids

**Status:** done

**What to build:** one clause in `lib/engine/langgraph/prompts/l3sf-verify.md`'s Inputs section that tells the verify role the artifact ids in the ticket's `## Audit` belong to earlier dispatches, plus a source pin in `tests/agent-frontmatter-audit.test.ts`.

**Live evidence (sweep qa-e2e-quick-2026-10-20-ling, round 3, ticket 05, verify dispatch 1):** the dispatch was refused with `transition T20 references stale evidence: some evidence_refs do not resolve to artifacts produced in this agent_result`. The Orchestrator's `allEvidenceResolved` (`lib/orchestrator-decide.ts`) requires every `evidence_refs[]` entry to resolve to a row of the same dispatch's `output_artifacts[]`. The verify envelope cited an id it had not produced. The ids a verify role can see are inherited: the ticket's `## Audit` rows carry `ci-test-report`, `ci-build-log` and `verification-report` from the earlier CI and review dispatches, and the role's Inputs tell it to read the audit. The re-dispatch passed (FR-3 verified at the exact-commit pin `3ce5228`, suite 19/19 green).

**Root shape:** `l3sf-implement.md`'s Inputs section states that the audit's prior events are history, not current state — the fix for bug 06 ("implement envelopes re-quoted prior dispatches' findings as their own state"). `l3sf-verify.md` has no equivalent clause: its Inputs bullet says only "Read it for the Status, the request body, and the audit context", and the Hard rule ("Never cite a non-produced artifact as evidence") states the rule without naming the inherited ids as the ones the role must not cite.

**Prompt fix (writing-for-agents):** one clause in the Inputs section's `ticket_path` bullet, pointing at the existing Hard rule rather than restating it. No new section, no new rule.

**Acceptance criteria:**

1. `l3sf-verify.md`'s Inputs section states that the audit's artifact ids belong to earlier dispatches — history, not evidence this dispatch produced — and points at the Hard rule that governs `evidence_refs[]`.
2. One source-pin test in `tests/agent-frontmatter-audit.test.ts` (sibling pin style, anchored on stable identifiers).
3. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** prompt file (`lib/engine/langgraph/prompts/`) — heavy scope, upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit).

**Related, recorded but not in scope:** the review role reads the same audit and has the same exposure; it has not produced a stale-evidence refusal in this sweep.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `a9d2edb` (fix(prompts): verify treats the audit's artifact ids as history (verify-audit-evidence-ids/01)). The acceptance criteria were verified against the current tree.
