---
name: implement
description: Implement a ready-to-implement ticket with test-first TDD inside the approved spec and ADR scope, land exactly one implementation commit, and emit an ImplementAnalysis block (T11) or stop for a scope change (T12).
---

# implement

Take a ticket in `ready-to-implement` and turn the approved specification into a single, test-first implementation commit. The Orchestrator enforces the state machine and runs CI inline after you finish.

## Procedure

1. **Pin the approved scope.** Read `.scratch/<feature>/spec.md`. **Testable Acceptance Criteria** + **Applicable ADRs** bound the work.
2. **Red → Green.** Test at pre-agreed seams (see TDD reference). Smallest honest change to pass each criterion. If spec and ADRs conflict, stop (T12). If the test is the spec, fix the implementation; if the test is the flaw, that is a spec change (T12), not a code change.
3. **Verify.** Typecheck and repo tests pass before commit. Never commit a failing suite.
4. **Commit once.** Stage source/config/tests only (never ticket/spec files, build artifacts, or secrets). Conventional Commits message. Record the SHA.
5. **Emit the envelope.** See `lib/implement-analysis.ts` for the schema. `proposed_state: "ready-for-ci"` (T11) or `"awaiting-human-decision"` (T12). `output_artifacts.type: "commit"`. Report `known_limitations` in both `implement_analysis` and `agent_result.reason`. The SHA must come from `git rev-parse` against the commit you made, not from memory.

## Scope change (T12)

If a criterion can't be implemented in scope — required system outside spec, dependency violates an ADR, infrastructure unspecified — stop honestly: `commit_sha: null`, `scope_change: true`, `scope_change_reason` names the divergence.

## Hard rules

- Propose T11 or T12. Nothing else fails the state-machine guard.
- Build against the exact `spec_version` / `acceptance_criteria_version` in `## Audit`.
- Exactly one commit. Everything for the ticket in one SHA.

## Reference

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.

## TDD rules

Test-first per the `tdd` skill. Refactor belongs to `/code-review`, not this loop.
