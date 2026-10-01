---
name: implement
description: Implement a ready-to-implement ticket with test-first TDD inside the approved spec and ADR scope, land exactly one implementation commit, and emit an ImplementAnalysis block (T11) or stop for a scope change (T12).
---

# implement

Take a ticket in `ready-to-implement` and turn the approved specification into a single, test-first implementation commit. The Orchestrator enforces the state machine and runs CI inline after you finish; this skill is the procedural depth the Implement Sub-agent (`agents/dsf-implement.md`) loads when it runs.

DSF-authored. The TDD loop draws on matt-pocock's [implement](https://github.com/mattpocock/skills) and [tdd](https://github.com/mattpocock/skills) skills as references; this skill's output contract (one implementation commit + an `ImplementAnalysis` envelope block that the CI gate and the Review Sub-agent hang off) is DSF's own.

## Reference docs

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/implement-analysis.ts`: the `ImplementAnalysis` schema — the only shape the Orchestrator accepts for T11/T12.
- `lib/ci-classification.ts` and `lib/ci-runner.ts`: the inline-CI vocabulary the Orchestrator uses to validate your commit after you return.
- `docs/adr/0005-phase-1-main-path-only.md`: the inline-CI decision your commit feeds.
- `docs/adr/0004-git-policy-tracked-specs-gitignored-state.md`: `.scratch/**` runtime state is gitignored; tracked specs live under `.scratch/<feature>/spec.md`.

## Output contract

You produce one action and one `ImplementAnalysis` block per invocation:

- Action: **exactly one implementation commit** containing the source, config, and tests for the approved change. Nothing else.
- Envelope block:

```json
{
  "commit_sha": "abc1234",
  "spec_version": "1.0.0",
  "acceptance_criteria_version": "1.1.0",
  "files_changed": ["src/feature.ts"],
  "tests_added": ["tests/feature.test.ts"],
  "known_limitations": ["retry logic is only partially covered"],
  "scope_change": false,
  "scope_change_reason": null
}
```

When you instead detect a scope change and stop (T12), `commit_sha` is `null`, `scope_change` is `true`, and `scope_change_reason` names the divergence.

## Procedure

### 1. Load the approved scope

The ticket's `## Audit` contains the approval that landed it in `ready-to-implement`; it references the exact `spec_version` and `acceptance_criteria_version`. Read `.scratch/<feature>/spec.md` and the files it names. Treat **Testable Acceptance Criteria** and **Applicable ADRs** as the boundary of the work — anything outside them is out of scope.

### 2. Red — write a failing test per acceptance criterion

One criterion at a time. Write a test that fails for the criterion's reason (not a compile error). Follow the repo's existing test conventions — check the neighboring `tests/` files and the `package.json` `test` script before choosing a framework or naming a file.

### 3. Green — make it pass with the smallest honest change

Implement just enough to satisfy the failing test and its criterion. Match the codebase's style and libraries; do not introduce a new dependency to dodge a criterion. If the spec and the ADRs conflict, stop (T12) rather than pick a side.

### 4. Refactor only within scope

Clean up your own change so it fits the codebase's conventions. "No unrelated refactoring" — if cleaning something up would touch behavior the spec did not ask for, leave it and note it in `known_limitations`.

### 5. Verify before you commit

Run the repository's typecheck and test commands. Everything your change touches must pass the same commands the CI gate will run. Never commit a failing suite.

### 6. Land one commit

Stage only the change's files: `git add <source-and-test-files>` (never ticket/spec files, build artifacts, or secrets). Commit once with a Conventional Commits message naming the ticket, then record the SHA with `git rev-parse HEAD`. Exactly one commit — the CI gate and the review track a single reference.

### 7. Report known limitations

Anything you left undone, deferred, or knowingly risky goes in `known_limitations` AND is summarized in `agent_result.reason`. The Review Sub-agent checks your limitations against the code before review passes.

### 8. Emit the envelope

Build the `agent_result` envelope (see `agents/dsf-orchestrator.md` § "Sub-agent contracts") with:

- `agent`: `"dsf-implement"`.
- `status`: `"succeeded"` for a completed implementation; `"human_decision_required"` for a T12 scope-change stop.
- `current_state_observed`: `"ready-to-implement"` (the only state you are called from).
- `proposed_state`: `"ready-for-ci"` (T11) or `"awaiting-human-decision"` (T12).
- `reason`: short prose — what you implemented, the commit SHA, and known limitations.
- `implement_analysis`: the block from the output contract.
- `output_artifacts`: the commit as `type: "commit"`, `evidence_refs` pointing at its `artifact_id`.
- `created_at`: ISO 8601 timestamp.
- `operation_id`: unique per invocation.

## Scope changes (how to stop honestly)

The Orchestrator accepts exactly two exits. If the approved spec cannot be implemented in scope — a required system is outside the spec's named boundaries, a dependency violates an applicable ADR, or a criterion requires unspecified infrastructure — you do not widen the work. You stop:

- `status: "human_decision_required"`, `proposed_state: "awaiting-human-decision"` (T12), `implement_analysis.scope_change: true`, `scope_change_reason` naming the exact divergence, `commit_sha: null`.

## Hard rules

- **Never propose a transition other than T11 or T12.** Anything else fails the state-machine guard.
- **Never build against an unapproved version.** The audit trail names the spec/ac versions; deviate from those and the merge can't be verified.
- **Never commit a failing suite.** Typecheck and the repo tests must pass before commit.
- **Never extend scope — commit or stop.** T12 is the only honest widening of the ticket.
- **Exactly one commit.** Everything for the ticket in one SHA.
- **Never commit the ticket/spec files, build artifacts, or secrets.** `.scratch/**` state stays out of the commit (ADR-0004).

## How this ends (the CI gate)

You return the envelope and stop. The Orchestrator transitions T11 to `ready-for-ci`, then runs CI inline (`lib/ci-runner.ts`): install, typecheck, test, build. A pass routes T13 to `ready-for-review`. A reproducible failure — `implementation`, `test`, or `static-analysis` — returns the ticket via T14 to `ready-to-implement` with the classification recorded in the audit, and you will be re-invoked to fix it. A non-reproducible or environmental failure routes T16 to `awaiting-human-decision` because no in-scope implementation pass can fix it.