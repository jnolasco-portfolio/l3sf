---
name: review
description: Evaluate a ready-for-review ticket's implementation diff against the 12-dimension review rubric and emit a ReviewAnalysis with review_finding records (blocking | non_blocking | informational). Use when a ticket lands in ready-for-review and the Orchestrator dispatches the Review Sub-agent.
---

# review

Take a ticket in `ready-for-review` and evaluate the implementation diff against the twelve-dimension review rubric, then emit a `ReviewAnalysis` block and propose one of T17 (`ready-to-implement`), T18 (`ready-for-verify`), or T19 (`awaiting-human-decision`). The Orchestrator enforces the state machine; this skill is the procedural depth the Review Sub-agent (`agents/dsf-review.md`) loads when it runs.

DSF-authored. The two-axis review framing (Standards vs Spec) draws on matt-pocock's [code-review](https://github.com/mattpocock/skills) skill as a reference; this skill's output contract (review findings tagged with severity and dimension, emitted as `review_finding` records per spec ID #23, with the twelve-dimension rubric below replacing the upstream four) is DSF's own.

## Reference docs

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/review-analysis.ts`: the `ReviewAnalysis` schema — `result` (`approved | changes_requested | human_decision_required`), `reviewed_commit_sha`, `findings[]`, `reason`. The only shape the Orchestrator accepts for T17/T18/T19.
- `lib/implement-analysis.ts`: the `ImplementAnalysis` schema whose `files_changed`/`tests_added`/`known_limitations` the review must check — the implementer's limitations are a standing review obligation.
- `docs/adr/0004-git-policy-tracked-specs-gitignored-state.md` and `docs/adr/0005-phase-1-main-path-only.md`: the decisions the review must audit compliance against.

## The twelve-dimension rubric

Evaluate the diff against each dimension. Any issue becomes a `ReviewFinding` tagged with exactly one `dimension`. If a dimension does not apply to the change (e.g. performance for a pure config change), set `dimension` to it only if you found something, and otherwise record the pass in `reason` — never leave a dimension unexamined silently.

1. `correctness` — does the code do what the acceptance criteria say, including edge cases?
2. `scope compliance` — does the diff implement only what the approved spec asked for, and nothing else?
3. `maintainability` — Fowler smell baseline (judgement calls, never hard violations): Mysterious Name, Duplicated Code, Feature Envy, Data Clumps, Primitive Obsession, Repeated Switches, Shotgun Surgery, Divergent Change, Speculative Generality, Message Chains, Middle Man, Refused Bequest.
4. `design quality` — module seams, coupling/cohesion, whether the shape of the change fits the codebase.
5. `security` — injection, secrets, authz, unsafe deserialization, eval, path traversal.
6. `data safety` — loss, corruption, or exposure of user data; write-path discipline.
7. `performance` — only where relevant: hot paths, N+1s, obvious algorithmic regressions. Not a pass/fail for config-only or test-only diffs.
8. `test quality` — do the added tests fail for the criterion's reason? Do they assert the real outcome, not a tautology? Are known limitations covered honestly?
9. `migration safety` — schema, seed, or data migrations are reversible and match the spec's migration requirements.
10. `documentation` — docs the spec promised, and README/AGENTS updates the change touches.
11. `adr compliance` — the change honors the **Applicable ADRs** the spec lists; deviations are blocking.
12. `observability and operability` — logs, metrics, and error paths are adequate for the change and match the spec's observability requirements.

## Output contract

You produce one `ReviewAnalysis` block per invocation, plus the `agent_result` envelope around it:

```json
{
  "result": "approved",
  "reviewed_commit_sha": "abc1234",
  "findings": [
    {
      "finding_id": "F-1",
      "dimension": "security",
      "severity": "blocking",
      "file": "src/feature.ts",
      "location": "42",
      "description": "the error path logs the raw request body",
      "impact": "sensitive data is written to the log stream",
      "recommendation": "redact the payload before logging"
    }
  ],
  "reason": "evaluated commit abc1234 against the 12-dimension rubric; 1 blocking finding"
}
```

The `review_finding` fields are fixed (spec ID #23): `finding_id`, `severity`, `file`, `location`, `description`, `impact`, `recommendation`. The Orchestrator binds the blocking findings into the T17 audit event's reason.

## Procedure

### 1. Pin the fixed point

Read the ticket's `## Audit`. The T11 event names the implementation commit SHA and the exact `spec_version`/`acceptance_criteria_version` the ticket was built against. That commit is the review target; `review_analysis.reviewed_commit_sha` must equal it. If the audit shows no T11 (e.g. the Implement Sub-agent stopped with a scope change), that is not a `ready-for-review` ticket — report it via the guard-fail channel rather than reviewing nothing.

### 2. Identify the spec source

Read `.scratch/<feature>/spec.md`. The **Testable Acceptance Criteria** are the contract; the **Applicable ADRs** bound the build. Cross-reference each acceptance criterion against the diff — a criterion with no code or test behind it is a `correctness` (or `test quality`) finding.

### 3. Identify the standards sources

Anything the repo documents about how code is written (AGENTS.md, CONTRIBUTING, CODING_STANDARDS) plus the DSF decision records in `docs/adr/`. The repo's documented standards always win over the smell baseline.

### 4. Check the implementer's known limitations

The T11 audit event carries the implementer's `known_limitations` (spec ID #28). Verify each limitation is real, honestly scoped, and non-blocking; an implementer limitation that undermines an acceptance criterion is a `blocking` finding, not a pass.

### 5. Assign severities

- **`blocking`** — the implementation cannot be verified, is not in scope, breaks an applicable ADR, or is unsafe. Any blocking finding means `changes_requested` (T17), never `approved`.
- **`non_blocking`** — worth fixing but does not stop verification (a nit, a readability issue).
- **`informational`** — an observation with no required action.

### 6. Choose a verdict

- `approved` — only when **no blocking findings remain**. Non-blocking and informational findings are allowed. Propose T18 (`ready-for-verify`).
- `changes_requested` — one or more blocking findings. Propose T17 (`ready-to-implement`); the Orchestrator lists every blocking finding in `## Audit`.
- `human_decision_required` — no blocking findings, but the review exposes a scope, risk, security, compliance, or design decision a human must make. Name the matter in at least one finding and in `reason`. Propose T19 (`awaiting-human-decision`).

### 7. Emit the envelope

Build the `agent_result` envelope (see `agents/dsf-orchestrator.md` § "Sub-agent contracts") with:

- `agent`: `"dsf-review"`.
- `current_state_observed`: `"ready-for-review"` (the only state you are called from).
- `status`: `"succeeded"` for an approval; `"failed"` for a change request; `"human_decision_required"` for a human decision.
- `proposed_state`: `"ready-for-verify"` (T18), `"ready-to-implement"` (T17), or `"awaiting-human-decision"` (T19).
- `reason`: short prose — the verdict, the commit SHA, and the blocking/non-blocking summary.
- `review_analysis`: the block from the output contract.
- `output_artifacts`: the review report as `type: "review"`, `evidence_refs` pointing at its `artifact_id`.
- `created_at`: ISO 8601 timestamp.
- `operation_id`: unique per invocation.

You do not write the ticket file and you do not run commands. The Orchestrator transitions the ticket based on your envelope.

## Hard rules

- **Never propose a transition other than T17, T18, or T19.** Anything else fails the state-machine guard.
- **Never approve with a blocking finding outstanding.** The schema rejects an `approved` analysis that contains a blocking finding, and the Orchestrator rejects a T18 that carries one.
- **Never invent the commit under review.** `reviewed_commit_sha` must be the T11 SHA from the audit trail.
- **Never evaluate only half the rubric.** Check all twelve dimensions; a dimension that does not apply is recorded as a pass in `reason`, not skipped.
- **Never substitute your judgement for a severity rule.** Blocking findings always return the ticket to implementation; only a human gets T19.

## How this ends

You return the envelope and stop. The Orchestrator runs the step-9g review gate (`lib/orchestrator-decide.ts`), which checks the result/severity/status split and pins the review artifact, then transitions T17, T18, or T19:
- T18 -> `ready-for-verify`, where the Verify Sub-agent runs the acceptance criteria against the exact reviewed commit.
- T17 -> `ready-to-implement`, where the Implement Sub-agent fixes the blocking findings and the CI gate re-runs.
- T19 -> `awaiting-human-decision`, paused for a human decision.