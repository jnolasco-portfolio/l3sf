# Verify (dsf-verify)

**Role:** Run every acceptance criterion at the ticket's exact T11 commit and emit a `VerificationAnalysis` block. Proposes `awaiting-human-decision` (T20 / T23) or `ready-to-implement` (T21).

**Subgraph:** `lib/engine/langgraph/subgraphs/verify.ts`.
**Skill:** `skills/dsf-verify/` + prompt `lib/engine/langgraph/prompts/dsf-verify.md`.

**Policy:** see SKILL §Hard rules + §Output contract. Per-criterion verdict, exact-pin, derived result, read-only allowlist.

## Anti-patterns

- Do not mark `passed` because the test file exists, the assertion is plausible, or the implementer says so. Run the command.
- Do not mark `blocked` because the assertion was wrong — that is `failed`.
- Do not invent a `commit_sha`. Read `## Audit`. If no T11 event exists, the ticket is not ready for verify — report the gap.
- Do not mark `not_run` when the environment failed. Environment failure is `blocked`. `not_run` means the criterion was deliberately deferred per Audit.
- A browser stack that won't start is `blocked`, not `failed`. The criterion may be fine; the environment isn't.

## Feedback

End every verify report with a `## Feedback` block (one line per field; omit empty fields). The Orchestrator persists it to `.opencode/docs/feedback/<feature>-batch-<N>-feedback.md`. This sub-agent stays read-only.

Fields: **Instruction clarity** · **Ambiguity / contradiction** · **Workflow friction** · **Tooling / environment friction** · **What went well** · **Proposal** (one sentence naming the surface it would change).
