---
name: verify
description: Verify a ready-for-verify ticket's acceptance criteria at its exact reviewed commit and emit a VerificationAnalysis block. Loads upstream `playwright-cli`, `e2e-testing-patterns`, and `api-testing` as protocols when criteria cover UI, REST/GraphQL, or end-to-end behavior. Use when the Orchestrator dispatches the Verify Sub-agent on a ticket in ready-for-verify.
---

# verify

Take a ticket in `ready-for-verify` and exercise every acceptance criterion against the exact reviewed commit (the T11 commit recorded in the ticket's `## Audit`), then emit a `VerificationAnalysis` envelope and propose T20, T21, or T23. The Orchestrator enforces the state machine (step-9h gate in `lib/orchestrator-decide.ts`); this skill is the procedural depth the Verify Sub-agent (`agents/dsf-verify.md`) loads when it runs.

DSF-authored. The exact-commit discipline draws on matt-pocock's [implement-spec](https://github.com/mattpocock/skills) skill; the three principles (test contracts not implementations, schema-as-contract, error paths and environment are part of the contract) share roots with [api-testing](https://github.com/mattpocock/skills) (authored by kindlmann). The `VerificationAnalysis` envelope shape is DSF's own.

## Verification method

Three paths, each active:

- **API / data**: exercise endpoints against the real store where feasible; assert status, shape, and atomicity. Reference upstream `api-testing` for REST/GraphQL criterion protocols (status, schema validation via Zod 4 / AJV, auth flows, pagination).
- **Rules / logic**: run the seam's focused tests and command-line checks; cite results as evidence.
- **UI / interactive**: deterministic via the project's Playwright suite (`npx playwright test`); observational by exercising the spec's `## Validation walkthrough` against the live app via `playwright-cli` MCP commands issued through `bash`. Per-AC evidence: screenshot, console, network capture, trace. Reference upstream `playwright-cli` (browser automation) and `e2e-testing-patterns` (locator strategy, flake prevention, trace capture).

## Upstream skills (referenced, not redefined)

Loaded by the Verify Sub-agent prompt at runtime. The skill names the protocols and the prompt brings them in.

- `playwright-cli` — browser automation surface. The verifier invokes Playwright through `bash`; the MCP commands issue page actions and capture artifacts.
- `e2e-testing-patterns` — Playwright/Cypress patterns, locator strategy, flake prevention, trace capture for deterministic suite runs.
- `api-testing` — REST/GraphQL criterion verification (status, schema via Zod 4 / AJV, auth flows, pagination, atomicity).

## Output contract

Emit one `VerificationAnalysis` block per invocation, wrapped in the `agent_result` envelope. The schema lives in `lib/verify-analysis.ts`; it is the only shape the Orchestrator accepts for T20 / T21 / T23.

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

### Evidence reference kinds

`evidence_refs[]` entries may carry an optional `kind` discriminator:

- `screenshot` — a captured PNG/JPEG of a UI state proving the AC visually.
- `console` — console log output for the page under test (error-free when asserted so).
- `network` — captured HAR or request log relevant to the assertion.
- `trace` — Playwright `trace.zip` (locator failures, timing, DOM snapshots).
- `command` — output of a CLI invocation exercising a non-UI criterion.
- `artifact` — generic file (JSON, fixture diff, saved response).

`kind` is optional in `lib/verify-analysis.ts`; entries without `kind` remain valid. The verifier sets `kind` whenever the evidence type is unambiguous (every UI AC should carry at least one of `screenshot | console | network | trace`).

### Per-criterion verdict

The per-criterion entry is the verdict — every spec acceptance criterion gets exactly one.

- `passed` — the criterion's observable behavior was demonstrated at the pinned commit.
- `failed` — a **product failure**: the behavior differs from the spec's acceptance criteria.
- `not_run` — **deliberately** not exercised, with the recorded reason for the deferral (typically a prior decision on the ticket, e.g. the Audit defers it to a later ticket). Distinct from `blocked`.
- `blocked` — an **environment failure**: the behavior is fine, but the environment prevented exercising it (missing dependency, unstartable service, no network).

The `result` is derived, never chosen independently:

| Criterion mix                          | `result` | Transition | Target state              |
|----------------------------------------|----------|------------|---------------------------|
| every criterion `passed`               | passed   | T20        | awaiting-human-decision   |
| any criterion `failed`                 | failed   | T21        | ready-to-implement        |
| no `failed`, any `not_run`/`blocked`   | blocked  | T23        | awaiting-human-decision   |

`failed` wins over `blocked`: a wrong result routes back to Implement via T21; an unstartable environment routes to a human via T23. Never classify a product failure as `blocked`, never an environment failure as `failed`.

Worked example. A ticket with three acceptance criteria — two `passed`, one `not_run` (deliberately deferred per `## Audit`). No `failed` criterion, but AC-003 is `not_run`, so the result is `blocked` (T23), not `passed`. A `passed` result requires every criterion `passed`, including the deferred one; a human decides whether to merge with the deferred criterion or send it back.

## Procedure

### 1. Pin the exact commit

Read the ticket's `## Audit`. The **last T11 event** names the implementation commit SHA (`[commit: <sha>; ...]`) and the exact `spec_version`/`acceptance_criteria_version` the ticket was built against. Check it out (or `git show` it) so the tree you exercise is the reviewed tree, never a re-derived or later one. `verification_analysis.commit_sha` must equal that SHA — the Orchestrator's step-9h gate rejects any other tree. The T11 SHA is recorded in `lib/implement-analysis.ts`; use that schema to read the audit.

### 2. Read the contracts

Read `.scratch/<feature>/spec.md` — the **Testable Acceptance Criteria** section is the numbered list of contracts you verify. A verification with fewer criterion entries than the spec lists is incomplete.

### 3. Build the command list

From the ticket's `features` and the criterion contracts, choose the commands that exercise each criterion for real: the project's `typecheck` and test suite, plus any criterion-specific check (a bench, a CLI invocation, a migration dry-run). For UI criteria, include:

- the project's Playwright suite (`npx playwright test <spec>`) for deterministic assertions, and
- `playwright-cli` MCP invocations through `bash` for live walkthrough against the spec's `## Validation walkthrough`.

Keep a running `commands_run[]` of the exact shell commands you execute. Captured artifacts (screenshots, console reports, network captures, trace zips) land under `.scratch/<feature>/verify/<ac-id>/`.

### 4. Capture the environment

Before running, record:

- `operating_system` — `uname -s` (or the container/platform label).
- `runtime_versions` — what the run actually used (`node --version`, `npm --version`, toolchain versions).
- `dependency_lock_hash` — `sha256sum` of the lockfile (`package-lock.json`, `pnpm-lock.yaml`, etc.), captured after a clean install (`npm ci` / equivalent) so the run is honest about the dependency set. `null` when the project has no lockfile.

### 5. Record one verdict per criterion

For each spec criterion, run the command and record an entry with `criterion_id` (match the spec's numbering), `status`, `evidence_refs[]` (point at the verification artifact you produce, with `kind` set to the appropriate discriminator — `screenshot | console | network | trace | command | artifact`), and `notes` (the exact assertion and its observed value, or the precise reason it could not run).

- The criterion's assertion produced a wrong result, a compile failure, or a thrown error the spec forbids → `failed`.
- The command could not even be attempted because of the environment (missing dependency, unstartable service, flaky infrastructure) → `blocked`.
- The criterion was deliberately not attempted because a recorded decision on the ticket defers it (e.g. the Audit already scoped it to a later ticket) → `not_run` with the decision cited in `notes`.

A skipped criterion is `blocked`/`not_run` with the reason recorded — never an invisible gap, and never a silent pass.

### 6. Derive the result and choose the proposal

Apply the table in the output contract.

- `passed` → propose `awaiting-human-decision` (T20): every criterion is `passed` and the verification artifact is recorded; a human still decides ship/merge.
- `failed` → propose `ready-to-implement` (T21): list the failing criteria in `agent_result.reason` — the Orchestrator binds them into the T21 audit event's reason, so `## Audit` carries the failures themselves.
- `blocked` → propose `awaiting-human-decision` (T23): the environment failure needs a human decision, not an implementation pass (Phase 1 substitutes T23 for the deferred T22 `blocked` state, ADR-0005). Name the unverified criteria so the human sees exactly what the environment prevented.

### 7. Emit the envelope and stop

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

After T20 or T23 a human decides ship/merge; after T21 the Implement Sub-agent fixes the failing criteria, then CI, review, and verification re-run. You return the envelope and stop.

## Hard rules

- **Never verify a re-derived commit.** `commit_sha` must equal the last T11 commit in `## Audit` — a later commit can fix what the reviewed tree demonstrably failed.
- **`result: "passed"` requires every criterion `passed`.** The schema and the step-9h gate both enforce this.
- **`failed` always wins, `blocked` only when nothing failed.** A wrong result is `failed` → T21; an unstartable environment is `blocked` → T23. Two routes, one rule.
- **Record every command you run.** `commands_run[]` is the reproducibility proof; commands the verifier executed but failed to record make the verification untraceable.
- **Don't mutate the tree you are proving.** Tool allowlist is `read`, `bash`, `glob`, `grep` — a buggy verifier must never write the repo.
- **UI evidence is required for visual-only ACs.** A criterion whose only contract is a rendered state must record at least one of `screenshot | console | network | trace` in `evidence_refs[]`, with the assertion's measured value (or absence of error) noted in `notes`. No silent visual pass.
- **Artifacts land in `.scratch/<feature>/verify/<ac-id>/`.** UI/API verifications write captured screenshots, console reports, network captures, and trace zips under that path. The repository working tree stays untouched; the orchestrator reads the artifacts via `artifact_id` references.
- **Browser availability is environment, not product failure.** When the browser stack (Playwright, headless Chromium) cannot start, route UI criteria to `blocked` with the reason recorded in `notes`. Never `failed`.
