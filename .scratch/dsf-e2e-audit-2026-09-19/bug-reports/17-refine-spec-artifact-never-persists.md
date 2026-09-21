# Bug report: refine worker's spec artifact never persists — schema rejects inline content

## Summary

Refine Sub-agents cannot complete T06 in the new engine. Two stacked failures:

1. The refine worker has no usable `write` tool in the dispatch harness (its
   messages say "The `write` tool is unavailable in this environment"), so it
   cannot write `.scratch/<feature>/spec.md` as `agents/dsf-refine.md` §3
   instructs.
2. Forced to ship the spec inline, the worker puts it in
   `output_artifacts[].content` — a field `OutputArtifactSchema` rejects
   (requires `uri` + `content_sha256`, schema-only canonical artifacts).

The engine also had no step to persist an inline spec, so even a worker that
got the shape right would have nothing to land on disk for downstream roles
and for the E2E's `refine lands spec` check.

Observed in the 2026-09-20 E2E (Phase D, ticket 01 refine dispatch):
`DISPATCH_FAILED — ENVELOPE_VALIDATION_FAILED output_artifacts.0.uri: Invalid
input: expected string, received undefined; output_artifacts.0.content_sha256:
Invalid input: ...`

An earlier refusal in the same run also showed `ENVELOPE_MALFORMED_JSON —
JSON.parse failed: formatted text with XML-like tags detected` caused by a
different worker emission: an **extra trailing closing brace** inside
`output_artifacts` (an element object "closed twice": `},\n    }`.
`jsonrepair` could not reconcile that ("Unexpected character ','") either.

## Expected behavior

- A refine worker can deliver the spec file either by writing it (canonical
  `uri` + `content_sha256`) or by embedding it as inline content; both shapes
  validate, and the engine materializes the inline shape to
  `.scratch/<feature>/spec.md` before the T06 decision, computing the
  content SHA-256 and canonicalizing the artifact.
- A stray extra `}` / `]` produced by the LLM around an otherwise-valid
  envelope does not sink the whole dispatch.

## Root cause

- `lib/engine/envelope_impl/schemas.ts` `OutputArtifactSchema` only accepted
  the canonical (file-written) artifact shape.
- `lib/engine/verbs/dispatch.ts` had no hydration step between envelope
  acquisition and the `decide` call.
- `lib/engine/envelope_impl/extractor.ts` `tryRepairJson` / `jsonrepair`
  could not recover from a stray closing brace.

## Fix (ticket 17)

- Schema: `OutputArtifactSchema` is now a union — canonical
  (`artifact_id` + `type` + `uri` + `content_sha256` + `created_at`) or inline
  (`artifact_id` + `type` + `content`, others optional).
- Dispatch: `hydrateSpecArtifacts` in `lib/engine/verbs/dispatch.ts` persists
  any inline `specification` artifact to the claimed `uri` (or
  `.scratch/<feature>/spec.md`), computes the SHA-256, and canonicalizes the
  artifact before `decide`.
- Extractor: `tryDropUnmatchedClosers` in `extractor.ts` drops `}`/`]` chars
  that appear where the JSON grammar cannot accept a closer, only accepting
  the result when the whole body parses.

## Source location

- `lib/engine/envelope_impl/schemas.ts`
- `lib/engine/verbs/dispatch.ts`
- `lib/engine/envelope_impl/extractor.ts`
- `tests/engine/verbs/dispatch.test.ts` (3 tests)
- `tests/engine/envelope.test.ts` (stray-closer repair tests)