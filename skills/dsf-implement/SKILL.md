---
name: implement
description: Implement a ready-to-implement ticket with test-first TDD inside the approved spec and ADR scope, land exactly one implementation commit, and emit an ImplementAnalysis block (T11) or stop for a scope change (T12).
---

# implement

Take a ticket in `ready-to-implement` and turn the approved specification into a single, test-first implementation commit. The Orchestrator enforces the state machine and runs CI inline after you finish.

## Procedure

1. **Pin the approved scope.** Read `.scratch/<feature>/spec.md`. **Testable Acceptance Criteria** + **Applicable ADRs** bound the work.
2. **Red → Green.** Test at pre-agreed seams (see TDD reference). Smallest honest change to pass each criterion. If spec and ADRs conflict, stop (T12).
3. **Verify.** Typecheck and repo tests pass before commit. Never commit a failing suite.
4. **Commit once.** Stage source/config/tests only (never ticket/spec files, build artifacts, or secrets). Conventional Commits message. Record the SHA.
5. **Emit the envelope.** See `lib/implement-analysis.ts` for the schema. `proposed_state: "ready-for-ci"` (T11) or `"awaiting-human-decision"` (T12). `output_artifacts.type: "commit"`. Report `known_limitations` in both `implement_analysis` and `agent_result.reason`.

## Scope change (T12)

If a criterion can't be implemented in scope — required system outside spec, dependency violates an ADR, infrastructure unspecified — stop honestly: `commit_sha: null`, `scope_change: true`, `scope_change_reason` names the divergence.

## Hard rules

- Propose T11 or T12. Nothing else fails the state-machine guard.
- Build against the exact `spec_version` / `acceptance_criteria_version` in `## Audit`.
- Exactly one commit. Everything for the ticket in one SHA.

## Reference

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.

## Anti-patterns

- Do not commit a failing suite. "Typecheck and repo tests pass before commit" (procedure §3) is the rule. A red commit is a scope change, not a workaround.
- Do not widen scope to fix a flaky test. If the test is the spec, fix the implementation. If the test is the flaw, that is a spec change (T12), not a code change.
- Do not bypass `commit_sha` validation by writing the SHA from memory. The 7-40 hex check in `lib/implement-analysis.ts` (line 68) is the gate; the SHA must come from `git rev-parse` against the commit you actually made.
- Do not mix `scope_change: false` with `commit_sha: null` (or vice versa). `lib/implement-analysis.ts` (lines 112–140) enforces the cross-field rule. Pick one row.
- Do not commit ticket/spec files, build artifacts, or secrets. The procedure §4 allowlist (source/config/tests) is the only legal stage. `.scratch/**` and `dist/**` are explicitly out.
- Do not add a fallback the spec did not ask for. An honest `known_limitations` entry is the right channel; an invented fallback is scope creep and will fail review.

## TDD rules (bundled)

- Test at **seams** (public interfaces). Never against internals.
- **Vertical slices**, one seam at a time. No horizontal slicing (all tests first, then all implementation).
- Avoid **implementation-coupled**, **tautological**, and horizontal-slice anti-patterns.
- Red before green. Refactor belongs to `/code-review`, not this loop.
