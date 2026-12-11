# Verify artifacts

What the Verify Sub-agent produces as evidence, how the envelope binds to it,
and who reads it.

## What the role can actually write

The verify role's tool allowlist is `read_file`, `search_files`,
`search_content`, `run_tests`, `run_typecheck`, `run_command`,
`read_artifact`, `write_todo` (`skills/l3sf-verify/schemas.ts`
`RoleTooling.tools`). It has no `write_file` and no `apply_patch`: a
verifier that is proving the tree must not mutate the tree it is proving.
`write_todo` mutates session-local state only.

So the role's evidence artifact is **one inline write-up inside the
envelope**, not a set of files on disk.

## The artifact

One row in the envelope's `output_artifacts[]`:

```json
{
  "type": "verification",
  "artifact_id": "verification-<feature>-<sha>",
  "uri": ".scratch/<feature>/verification/<sha>.md",
  "content": "<the verification write-up>"
}
```

- `artifact_id` — opaque string. The convention is
  `verification-<feature>-<sha>` (e.g. `verification-hello-world-abc1234`).
- `uri` — the path the write-up would live at if it were written to disk.
  The role does not write it.
- `content` — the write-up itself. `content_sha256` is accepted only as a
  non-empty string, so ship the write-up inline and omit the hash when it
  cannot be computed.
- `type` — `verification`. The engine's merge guards read the row back
  through `verificationPassFromAudit` (`lib/merge-analysis.ts`).

## Binding to the envelope

Every evidence reference — top-level `evidence_refs[]` and each
`verification_analysis.acceptance_criteria_results[].evidence_refs[]` entry —
has:

- `artifact_id` — must resolve to a row of **this dispatch's own**
  `output_artifacts[]`. The Engine's `allEvidenceResolved`
  (`lib/orchestrator-decide.ts`) rejects a ref that does not, and the
  prompt's hard rules say the same: never cite an inherited artifact id.
  Earlier dispatches' ids (`ci-test-report`, `ci-build-log`,
  `review-report`, …) are history, not evidence this dispatch produced.
- `kind` — one of `screenshot | console | network | trace | command | artifact`.
  Optional in the schema; set it whenever the evidence type is unambiguous.
  Use `command` for `run_tests` / `run_typecheck` output and `artifact`
  for `read_artifact` fetches. UI criteria should carry at least one of
  the UI kinds.

## Per-criterion status

One entry per acceptance criterion the ticket owns (ADR-0031 — the ticket's
own group, not the spec's whole list):

- `passed` — the criterion was exercised and held.
- `failed` — a **product failure**: a wrong result or a build error in the
  criterion's own code.
- `not_run` — deliberately not attempted.
- `blocked` — an **environment failure**: the criterion could not even be
  attempted (dependency missing, service would not start).

`verification_analysis.result` must match the per-criterion mix exactly:
`passed` requires every criterion `passed`; `failed` requires at least one
`failed`; `blocked` requires no `failed` and at least one `not_run` or
`blocked`. A `failed` criterion is a product failure and wins over an
environment failure.

## Hygiene

- The working tree stays untouched. The role reaches a browser only through
  `run_command`, and records what it saw in the inline write-up.
- Binary content does not go in the envelope. A large trace is summarised
  (size, where it lives, what it shows), not embedded.
- `operating_system` and `runtime_versions` are required and must be
  non-empty — they cannot be left blank or guessed.

## Related

- `lib/engine/langgraph/prompts/l3sf-verify.md` — procedure and hard rules.
- `lib/verify-analysis.ts` — schema for the envelope; `EvidenceRef` carries
  the `kind` field; `implementationCommitFromAudit` resolves the
  exact-commit pin.
- `lib/orchestrator-decide.ts` — `allEvidenceResolved`, the guard that
  rejects a ref the dispatch did not produce.
