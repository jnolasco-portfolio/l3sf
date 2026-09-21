# 17: Hydrate the refine worker's inline spec artifact and repair stray closers

Refine Sub-agents cannot complete T06 in the new engine: the dispatch harness
gives them no usable `write` tool, they inline the spec into
`output_artifacts[].content`, and the envelope schema rejects that shape. A
different worker emission (a stray extra `}` inside `output_artifacts`)
additionally sinks extraction even though the payload is otherwise valid.

**Found during E2E on 2026-09-20** (Phase D, ticket 01 refine dispatch —
`ENVELOPE_VALIDATION_FAILED`/`ENVELOPE_MALFORMED_JSON`). Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/17-refine-spec-artifact-never-persists.md`.

**What to build:**

1. `lib/engine/envelope_impl/schemas.ts`: make `OutputArtifactSchema` a union
   of the canonical shape (`artifact_id` + `type` + `uri` + `content_sha256`
   + `created_at`) and an inline shape (`artifact_id` + `type` + `content`,
   `uri`/`content_sha256`/`created_at` optional).
2. `lib/engine/verbs/dispatch.ts`: before `decide` for the `refine` role,
   `hydrateSpecArtifacts` persists any inline `specification` artifact to its
   claimed `uri` (or `.scratch/<feature>/spec.md`), computes the SHA-256,
   sets `created_at`, and canonicalizes the artifact (drops the inline
   `content`).
3. `lib/engine/envelope_impl/extractor.ts`: add `tryDropUnmatchedClosers` to
   `tryRepairJson` — remove `}`/`]` characters that appear where the JSON
   grammar cannot accept a closer (stray duplicate close of an already-closed
   value), accepting the reconstruction only when the whole body parses.
4. Tests: `tests/engine/verbs/dispatch.test.ts` (inline hydration writes
   spec.md and applies T06; claimed-uri honored; canonical artifacts pass
   un-hydrated) and stray-closer repairability in `tests/engine/envelope.test.ts`.

**Blocked by:** None.

**Status:** done

- [x] Schema union accepts inline artifact content.
- [x] Dispatch hydrates inline specification artifact to spec.md + sha256.
- [x] Stray `}`/`]` recovery in the repair path.
- [x] Regression tests (dispatch hydrate x3, envelope stray-closer x2).
- [x] Full suite green (749/749).