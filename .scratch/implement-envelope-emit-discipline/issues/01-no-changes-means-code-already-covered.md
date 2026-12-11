# Implement prompt: "honest no-changes" must not cover a dispatch that has not written the code its plan calls for

**Status:** done

**What to build:** one fold-in at the "The envelope carries exactly one of `commit_sha` or `scope_change: true`" bullet in `lib/engine/langgraph/prompts/l3sf-implement.md` `## Envelope rules`, plus one source-pin assert in `tests/agent-frontmatter-audit.test.ts`.

**Live evidence (sweep qa-e2e-quick-2026-10-19-rerun, Ling corridor 2026-10-20):** four consecutive Ornith dispatches (7-10) completed grounding, then voluntarily emitted an honest no-changes envelope (`[scope_change: No implementation commit was produced in this dispatch...]`) instead of continuing to the Per-call TDD directive in the same run — quoting the prompt's own "honest no-changes answer" rule as the justification. Steps dropped monotonically (18 → 23 → 17 → 16); the loop ends right at the grounding→implementation boundary and the corridor never reaches write-time work. The model reads "no changes" as "nothing changed in this dispatch," not as the prompt's intended "no change is needed."

**Root shape:** `## Envelope rules` says `scope_change: true` (with reason) "is set when an honest no-changes answer is required" without defining the term. A model that has only read/explored/grounded satisfies its own reading of "no changes" and stops early. The Per-call directive already says "The failing test, the implementation, and one commit must all land in this single tool loop run" — but the exit path via the envelope bullet wins the race.

**Prompt fix (writing-for-agents):** define the term at the same bullet, one sentence: the honest no-changes answer applies when the ticket's goal is already satisfied by existing code (or a reproducible blocker stops the ladder inside this dispatch) — a dispatch whose plan calls for new code is not no-changes merely because grounding finished; continue the Per-call directive and write the failing test in the same run. State the positive behavior; no ban list; no new section; single home (do not restate in the Per-call directive).

**Acceptance criteria:**
1. The `scope_change` bullet in `## Envelope rules` defines "honest no-changes": goal already covered by existing code, or a reproducible in-scope-dispatch blocker; grounding/exploration alone does not make a dispatch a no-changes answer.
2. One source-pin assert in `tests/agent-frontmatter-audit.test.ts` verifying the definition is present (anchored on stable identifiers like `no-changes answer` / `already satisfied` / `grounding`), same pin style as the sibling implement asserts.
3. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (prompt file) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). One insertion site; prune adjacent text that contradicts the new definition.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `1d2d383` (fix(prompts): implement's honest no-changes means goal already covered, not work unfinished (implement-envelope-emit-discipline/01)). The acceptance criteria were verified against the current tree.
