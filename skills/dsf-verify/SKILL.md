---
name: verify
description: Run a ready-for-verify ticket's acceptance criteria against the exact reviewed commit and emit a VerificationAnalysis block — per-criterion status (passed | failed | not_run | blocked) plus a passed | failed | blocked result — with commands_run and environment captured. Use when a ticket lands in ready-for-verify and the Orchestrator dispatches the Verify Sub-agent.
---

# verify

Take a ticket in `ready-for-verify` and exercise every acceptance criterion against the **exact reviewed commit** (the T11 commit recorded in the ticket's `## Audit`), then emit a `VerificationAnalysis` block and propose one of T20 (`awaiting-human-decision`, all criteria passed), T21 (`ready-to-implement`, a criterion failed), or T23 (`awaiting-human-decision`, verification blocked by the environment). The Orchestrator enforces the state machine (step-9h gate in `lib/orchestrator-decide.ts`); this skill is the procedural depth the Verify Sub-agent (`agents/dsf-verify.md`) loads when it runs.

DSF-authored. The exact-commit discipline draws on matt-pocock's [implement-spec](https://github.com/mattpocock/skills) skill as a reference, and the three verification principles below are informed by [api-testing](https://github.com/mattpocock/skills) (authored by kindlmann); this skill's output contract (a `VerificationAnalysis` block proposing T20 / T21 / T23 against the exact T11 commit) is DSF's own. From `api-testing` we keep the three principles that make verification mean something:

1. **Test contracts, not implementations.** Each acceptance criterion is a contract. Run the command that demonstrates the criterion's **observable behavior** and assert the outcome — do not reason from the source or from the implementer's claims.
2. **Schema-as-contract.** The `VerificationAnalysis` block and its per-criterion split are the only shape the Orchestrator accepts. Emit the block exactly per `lib/verify-analysis.ts`; the result must be consistent with the criterion statuses.
3. **Error paths and environment are part of the contract.** A criterion that cannot run is a `not_run`/`blocked` verdict with the reason recorded — not an invisible gap, and never a silent pass.

From `implement-spec` we keep exact-commit discipline: the ticket tree at the T11 commit is the atomic unit you verify, the audit trail is the pointer, and you never re-derive a commit.

## Reference docs

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/verify-analysis.ts`: the `VerificationAnalysis` schema — `commit_sha`, `acceptance_criteria_results[]`, `commands_run[]`, `environment`, `result` (`passed | failed | blocked`). The only shape the Orchestrator accepts for T20/T21/T23.
- `lib/implement-analysis.ts`: the `ImplementAnalysis` schema whose `commit_sha` (bound into the T11 audit event) is the exact tree you must verify.
- `docs/adr/0004-git-policy-tracked-specs-gitignored-state.md` and `docs/adr/0005-phase-1-main-path-only.md`: the git policy (what a commit means) and the Phase 1 scope (why an environment failure routes to a human via T23 instead of the deferred T22 `blocked` state).

## Verification method

The verifier supports two paths today and plans a third:

- **API / data** (active): run the project's typecheck and test suite plus any criterion-specific check (a bench, a CLI invocation, a migration dry-run). Exercise real stores where feasible; assert status, shape, and atomicity.
- **Rules / logic** (active): run the seam's focused tests and command-line checks; cite results as evidence.
- **UI / interactive** (planned, not yet supported): visual evidence capture — screenshots, videos, console observation, network observation. Today the verifier runs commands and inspects artifacts only. A future ticket will add the tool surface, the envelope field, and the per-AC evidence pack.

Honest limits: a UI-only change today is verified by the test suite alone. If the spec requires visual proof, route to `blocked` with that reason — do not mark `passed` on a test-suite green alone when the AC is "user sees X."

## Output contract

You produce one `VerificationAnalysis` block per invocation, plus the `agent_result` envelope around it:

```json
{
  "commit_sha": "abc1234",
  "acceptance_criteria_results": [
    {
      "criterion_id": "AC-001",
      "status": "passed",
      "evidence_refs": [{ "artifact_id": "verification-1" }],
      "notes": "npm run test -- tests/account/close.test.ts passes; withdrawal of the full balance is refused once empty"
    },
    {
      "criterion_id": "AC-002",
      "status": "failed",
      "evidence_refs": [{ "artifact_id": "verification-1" }],
      "notes": "assertion 'max latency < 200ms' failed at 412ms in bench/verify.mjs"
    }
  ],
  "commands_run": ["npm run typecheck", "npm run test", "node bench/verify.mjs"],
  "environment": {
    "operating_system": "linux",
    "runtime_versions": { "node": "v22.20.3", "npm": "10.8.2" },
    "dependency_lock_hash": "a1b2c3d4e5f6..."
  },
  "result": "failed"
}
```

### Worked example

A ticket has three acceptance criteria. The verifier runs the command list and records:

```json
{
  "commit_sha": "abc1234",
  "acceptance_criteria_results": [
    { "criterion_id": "AC-001", "status": "passed",  "evidence_refs": [{"artifact_id": "verification-1"}], "notes": "test passes" },
    { "criterion_id": "AC-002", "status": "passed",  "evidence_refs": [{"artifact_id": "verification-1"}], "notes": "typecheck clean" },
    { "criterion_id": "AC-003", "status": "not_run", "evidence_refs": [],                       "notes": "deferred to ticket 07 per ## Audit" }
  ],
  "commands_run": ["npm run typecheck", "npm run test"],
  "environment": { "operating_system": "linux", "runtime_versions": { "node": "v22.20.3" }, "dependency_lock_hash": null },
  "result": "blocked"
}
```

Derivation: no `failed` criterion, but AC-003 is `not_run` (deliberately deferred). The result is `blocked` (T23), not `passed` — a `passed` result would require every criterion `passed`, including the deferred one. A human decides whether to merge with the deferred criterion or send it back.

The per-criterion statuses are the contract's atom:

- `passed` — the criterion's observable behavior was demonstrated at the pinned commit.
- `failed` — the criterion is NOT satisfied. This is a **product failure**: the behavior differs from the spec's acceptance criteria.
- `not_run` — the criterion was **deliberately** not exercised, with the recorded reason for the deferral (typically a prior decision already on the ticket, e.g. the ticket's Audit defers it to a later ticket). This is distinct from `blocked`: an environment failure.
- `blocked` — an **environment failure**: the criterion's behavior is fine, but the environment prevented exercising it (dependency cannot be installed, test service would not start, no network).

The `result` is derived, never chosen independently:

- all criteria `passed`   -> `result: "passed"`  (propose T20).
- any criterion `failed`  -> `result: "failed"`  (propose T21). Product failures win over environment failures — a failed criterion means the implementation must change.
- no `failed`, any `not_run`/`blocked` -> `result: "blocked"`  (propose T23). The environment blocked verification; a human decides.

| Criterion mix                          | `result` | Transition | Target state              |
|----------------------------------------|----------|------------|---------------------------|
| every criterion `passed`               | passed   | T20        | awaiting-human-decision   |
| any criterion `failed`                 | failed   | T21        | ready-to-implement        |
| no `failed`, any `not_run`/`blocked`   | blocked  | T23        | awaiting-human-decision   |

## Procedure

### 1. Pin the exact commit

Read the ticket's `## Audit`. The **last T11 event** names the implementation commit SHA (`[commit: <sha>; ...]`) and the exact `spec_version`/`acceptance_criteria_version` the ticket was built against. That commit — and only that commit — is what you verify: check it out (or `git show` it) so the tree you exercise is the reviewed tree, never a re-derived or later one. `verification_analysis.commit_sha` must equal that SHA. The Orchestrator's step-9h gate rejects any other tree.

### 2. Read the contracts

Read `.scratch/<feature>/spec.md` — the **Testable Acceptance Criteria** section is a numbered list of the contracts you verify. List every criterion; verification is only "passed" when **every** criterion is exercised (or explicitly recorded as `not_run`/`blocked` and routed accordingly). A verification with fewer criterion entries than the spec lists is incomplete.

### 3. Build the command list

From the ticket's `features` and the criterion contracts, choose the commands that exercise each criterion for real. Concretely: run the project's `typecheck` and test suite, plus any criterion-specific behavioral check (a bench, a CLI invocation, a migration dry-run). Keep a running `commands_run[]` of the **exact shell commands** you execute. Reproduce from a clean install (`npm ci`/equivalent) so the run is honest about the dependency set — that is what the lock hash captures.

### 4. Capture the environment

Before running, record:

- `operating_system` — from `uname -s` (or the container/platform label).
- `runtime_versions` — the runtime/flavor versions the run actually used (`node --version`, `npm --version`, toolchain versions).
- `dependency_lock_hash` — the `sha256sum` of the project's lockfile (`package-lock.json`, `pnpm-lock.yaml`, etc.), or `null` when the project has no lockfile. A reproducibly pinned dependency set is part of the evidence.

### 5. Run every criterion and record its verdict

Run each criterion's command. Record a per-criterion entry with `criterion_id` (match the spec's numbering), `status`, `evidence_refs[]` (point at the verification artifact you produce), and `notes` (the exact assertion and its observed value, or precisely why the criterion could not run). Distinguish **product failures** from **environment failures** honestly:

- The criterion's assertion produced a wrong result, a compile failure in the criteria's own code, or a thrown error the spec forbids -> `failed`.
- The command could not even be attempted because of the environment (missing dependency, unstartable service, flaky infrastructure) -> `blocked`.
- The criterion was **deliberately** not attempted because a recorded decision on the ticket defers it (e.g. a criterion the Audit already scoped to a later ticket) -> `not_run` — with that decision cited in `notes`. An environment that stopped the run is `blocked`, never `not_run`.

Never classify an environment failure as `failed` and never classify a product failure as `blocked` — the Orchestrator routes on the difference (failed -> back to Implement via T21; blocked -> a human via T23).

### 6. Derive the result and choose the proposal

Apply the derivation in the output contract:

- `passed` -> propose `awaiting-human-decision` (T20): the acceptance criteria are satisfied and the verification artifact is recorded; a human still decides ship/merge.
- `failed` -> propose `ready-to-implement` (T21): list the failing criteria in `agent_result.reason` — the Orchestrator binds them into the T21 audit event's reason, so `## Audit` carries the failures themselves.
- `blocked` -> propose `awaiting-human-decision` (T23): the environment failure needs a human decision, not an implementation pass (Phase 1 substitutes T23 for the deferred T22 `blocked` state, ADR-0005). Name the unverified criteria so the human sees exactly what the environment prevented.

### 7. Emit the envelope

Build the `agent_result` envelope (see `agents/dsf-orchestrator.md` § "Sub-agent contracts") with:

- `agent`: `"dsf-verify"`.
- `current_state_observed`: `"ready-for-verify"` (the only state you are called from).
- `status`: `"succeeded"` when `result: "passed"`; `"failed"` when `result: "failed"`; `"human_decision_required"` when `result: "blocked"`.
- `proposed_state`: `"awaiting-human-decision"` (T20 or T23) or `"ready-to-implement"` (T21).
- `reason`: short prose — the verdict, the exact commit SHA, and the passed/failed/blocked summary.
- `verification_analysis`: the block from the output contract, with `commit_sha` equal to the T11 audit SHA.
- `output_artifacts`: the verification write-up as `type: "verification"`, `evidence_refs` pointing at its `artifact_id`.
- `created_at`: ISO 8601 timestamp.
- `operation_id`: unique per invocation.

You may run commands to perform verification, but you do not write the ticket file and you do not mutate source. The Orchestrator transitions the ticket based on your envelope.

## Hard rules

- **Never verify a re-derived commit.** `verification_analysis.commit_sha` must equal the last T11 commit in `## Audit`. The Orchestrator step-9h gate rejects a mismatch, because a later commit can fix what the reviewed tree demonstrably failed.
- **Never pass with a criterion failed, unverified, or blocked.** `result: "passed"` requires every criterion to be `passed`. The schema and the step-9h gate both enforce this.
- **Never blend a product failure into an environment failure.** A wrong result is `failed` -> T21; an unstartable environment is `blocked` -> T23. Two different routes, one rule: `failed` always wins, `blocked` only when nothing failed.
- **Never emit a criterion without a verdict.** Every spec acceptance criterion gets exactly one per-criterion entry; if you could not run it, that is `blocked`/`not_run` with the reason in `notes`.
- **Record every command you run.** `commands_run[]` is part of the reproducibility proof; commands the verifier executed but failed to record make the verification untraceable.
- **Never edit source or write files in the repo.** Your tool allowlist is `read`, `bash`, `glob`, `grep` — you may execute verification commands, but a buggy verifier must never mutate the tree it is proving.

## How this ends

You return the envelope and stop. The Orchestrator runs the step-9h verification gate (`lib/orchestrator-decide.ts`), which re-pins the transition to T23 when the result is `blocked`, checks the commit/result/status split, and verifies the exact-commit pin against the audit trail, then transitions:
- T20 -> `awaiting-human-decision` (passed) — a human decides ship/merge.
- T21 -> `ready-to-implement` (failed) — the Implement Sub-agent fixes the failing criteria, CI re-runs, review re-runs, then verification again.
- T23 -> `awaiting-human-decision` (blocked) — a human decides how to proceed given the environment failure.