# Verify (dsf-verify)

**Role:** Build at exact implementation commit, run every acceptance criterion, produce `verification_analysis`. Proposes `awaiting-human-decision` (T20 passed / T23 blocked) or `ready-to-implement` (T21 failed).

**Subgraph:** `lib/engine/langgraph/subgraphs/verify.ts`.
**Skill:** `skills/dsf-verify/` + prompt `lib/engine/langgraph/prompts/dsf-verify.md`.

## Glossary

- **T11** — the implement transition; the commit SHA lives in its audit-event reason (`[commit: <sha>; spec <v>; acceptance criteria <v>]`).
- **T20 / T21 / T23** — the three verify transitions (passed / failed / blocked).
- **`## Audit`** — the ticket's audit log; the last T11 event pins the verified commit.

## Policy invariants

These are reviewable at the doc surface; the SKILL section that owns each is named. Any change to a policy updates both the role card bullet and the SKILL section in the same commit.

- **Exact-commit pin** (SKILL §1): `verification_analysis.commit_sha` must equal the last T11 commit in `## Audit`. The Orchestrator's step-9h gate rejects a mismatch. Never verify a re-derived commit.
- **Result derivation is schema-enforced** (SKILL §Output contract + `lib/verify-analysis.ts` lines 351–395): `passed` ⇔ every criterion `passed`; `failed` ⇔ at least one `failed`; `blocked` ⇔ no `failed` and at least one `not_run`/`blocked`. The result is derived, never chosen. The cross-field check rejects a mislabeled envelope, so the role card does not invent a fourth `result`.
- **`failed` ≠ `blocked`** (SKILL §Hard rules): a wrong assertion is `failed` → T21; an unstartable environment is `blocked` → T23. Two different routes. `failed` always wins.
- **Per-criterion verdict required** (SKILL §Output contract): every acceptance criterion gets exactly one entry. An unrun criterion is `not_run` (deferred) or `blocked` (environment), never silently absent.
- **Read-only discipline** (SKILL §Hard rules): tool allowlist is `read_file` / `search_files` / `search_content` / `run_tests` / `run_typecheck` / `read_artifact` / `write_todo`. No `apply_patch`, no `create_commit`, no `inspect_git_diff`. The verifier cannot mutate the tree it is proving.
- **Commands are recorded** (SKILL §3 + §5): `commands_run[]` is part of the reproducibility proof. Commands the verifier ran but failed to record make the verification untraceable.
- **When in doubt, `blocked` not `passed`** (SKILL §Hard rules): a wrong `passed` routes to merge; a `blocked` routes to a human. `blocked` is the safer fallback.

## Routing (the three-transition table)

The result is derived from the criterion mix, never chosen independently. The three-row projection is canonical and is enforced again by the Orchestrator's step-9h gate via the cross-field consistency check in `lib/verify-analysis.ts` (lines 351–395), so a mislabeled envelope is rejected.

| Criterion mix                        | `result` | Transition | Target state              | Why |
|--------------------------------------|----------|------------|---------------------------|------|
| every criterion `passed`             | `passed` | T20        | `awaiting-human-decision` | Verification succeeded at the pinned commit. A human still decides ship/merge. |
| any criterion `failed`               | `failed` | T21        | `ready-to-implement`      | Product failure; an in-scope Implement pass can fix the failing criteria. The Orchestrator binds the failing criterion IDs into the T21 audit event reason. |
| no `failed`, any `not_run`/`blocked` | `blocked`| T23        | `awaiting-human-decision` | Environment failure; an Implement pass cannot recover. T23 is the Phase 1 substitute for the deferred T22 (`blocked` state, per ADR-0005). |

`failed` always wins: a single `failed` criterion makes the result `failed` even when other criteria are `blocked`. The three-way split in `lib/verify-analysis.ts` (`VERIFICATION_RESULTS` + the cross-field check) is the source of truth; the role card does not invent a fourth `result`.

## Anti-patterns

- Do not mark `passed` because the test file exists, the assertion is plausible, or the implementer says so. Run the command.
- Do not mark `blocked` because the assertion was wrong — that is `failed`.
- Do not invent a `commit_sha`. Read `## Audit`. If no T11 event exists, the ticket is not ready for verify — report the gap.
- Do not mark `not_run` when the environment failed. Environment failure is `blocked`. `not_run` means the criterion was deliberately deferred per a recorded decision on the ticket.

## Verification method (see SKILL)

Three paths, each active:

- **API / data** — endpoints hit the real store; status, shape, atomicity asserted. Upstream `api-testing` supplies the protocol.
- **Rules / logic** — seam tests + CLI checks; results cited as evidence.
- **UI / interactive** — Playwright suite via `bash` for deterministic assertions; spec's `## Validation walkthrough` exercised live via `playwright-cli` MCP commands issued through `bash`. Per-AC evidence: screenshot, console, network capture, trace. Upstream `playwright-cli` + `e2e-testing-patterns` supply the protocol.

UI evidence is captured under `.scratch/<feature>/verify/<ac-id>/`. The verifier reaches the browser through `bash`; the working tree stays untouched. When the browser stack cannot start, UI criteria route to `blocked`, never `failed`.

## Upstream skills (loaded at runtime)

- `playwright-cli` — browser automation surface (MCP).
- `e2e-testing-patterns` — Playwright/Cypress patterns, flake prevention, locator strategy, trace capture.
- `api-testing` — REST/GraphQL criterion verification (schema via Zod 4 / AJV, status, atomicity).

## Hard evidence discipline

A UI criterion needs at least one of `screenshot | console | network | trace` in `evidence_refs[]` to count as `passed`. Visual-only assertions record the measured value (e.g. `CLS = 0.012`) in `notes`. An unrun criterion is `not_run` (deferred per Audit) or `blocked` (environment); never an invisible gap, never a silent pass.

## Key behaviors

- `acceptance_criteria_results[]`; per-criterion status (`passed` | `failed` | `not_run` | `blocked`).
- `evidence_refs[]` entries carry `kind` (`screenshot | console | network | trace | command | artifact`); the field is optional but set whenever the evidence type is unambiguous.
- `verified_commit_sha` must match T11 audit event.
- `result` is derived from the criterion mix (see SKILL §Output contract).

## Feedback (factory parity)

End every verify report with a `## Feedback` block. The Orchestrator persists it to `.opencode/docs/feedback/<feature>-batch-<N>-feedback.md`; this sub-agent stays read-only. Keep to one line per field, omit fields with nothing to report:

- **Instruction clarity** — were the spec chain, proof-artifact requirements, and delegation message clear?
- **Ambiguity / contradiction** — proof expectations that collided with what the spec actually permitted.
- **Workflow friction** — UI evidence flow, state-machine gaps, routing confusion.
- **Tooling / environment friction** — Playwright CLI vs MCP seam, artifact capture, missing env that forced `blocked`.
- **What went well** — honesty discipline, per-AC evidence, artifact capture practice.
- **Proposal** — one sentence naming the surface it would change (skill, agent contract, doc).
