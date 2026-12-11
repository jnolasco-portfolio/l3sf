# Verify (l3sf-verify)

**Role:** Run every acceptance criterion at the ticket's exact T11 commit and emit a `VerificationAnalysis` block. Proposes `awaiting-human-decision` (T20 / T23) or `ready-to-implement` (T21).

**Host:** `lib/engine/opencode-carrier.ts` (model loop, via `lib/engine/dispatch.ts` › `runAgent`).
**Typed contract:** `skills/l3sf-verify/schemas.ts`.
**Prompt:** `lib/engine/langgraph/prompts/l3sf-verify.md`.

**Policy:** see the bundled prompt's §Hard rules + §Output contract. Per-criterion verdict, exact-pin, derived result, read-only allowlist.

## Anti-patterns

- Do not mark `passed` because the test file exists, the assertion is plausible, or the implementer says so. Run the command.
- Do not mark `blocked` because the assertion was wrong — that is `failed`.
- Do not invent a `commit_sha`. Read `## Audit`. If no T11 event exists, the ticket is not ready for verify — report the gap.
- Do not mark `not_run` when the environment failed. Environment failure is `blocked`. `not_run` means the criterion was deliberately deferred per Audit.
- A browser stack that won't start is `blocked`, not `failed`. The criterion may be fine; the environment isn't.

## Feedback

The envelope carries an optional `feedback` block (`lib/engine/envelope_impl/schemas.ts`): instruction clarity, ambiguity/contradiction, workflow friction, tooling/environment friction, what went well, and a proposal naming the surface it would change. All fields are single-line strings; absent fields are omitted, never written empty.

**Not wired today.** The bundled prompt does not ask for a feedback block, and no engine code persists one to disk — the CI `explain` node that was to write it was removed with the native role loop (`.scratch/corridor-2026-10-22/issues/32`). The field is on the envelope so a role that emits one is carried without a schema change; nothing emits one yet.
