# Bug report: implement worker emits commit-record artifact without `artifact_id` → T11 envelope validation refused

## Summary

Phase D ticket 01 implement on run17 (2026-09-21 15:39:12Z) returned an
envelope that **did** populate `implement_analysis` (ticket 23 fix held!)
but emitted an `output_artifacts[0]` whose schema validation refused:

```
ENVELOPE_VALIDATION_FAILED — output_artifacts.0: Invalid input
```

The worker emitted:

```json
{
  "type": "commit",
  "uri": "file:///tmp/capstone-todo/.git/HEAD",
  "sha": "1c9813d24e3f0d69ca10a54b0340f4190f2e942b"
}
```

— no `artifact_id`. `RecordArtifactSchema` (ticket 19) requires
`artifact_id: z.string().min(1)`; `CanonicalOutputArtifactSchema` requires
`artifact_id` + `uri` + `content_sha256` + `created_at`; neither matches.
The `OutputArtifactSchema` union tries each in order and all reject.

The engine is technically correct (the worker omitted a required field),
but `sha` is **the** natural identity of a commit-record artifact: `sha`
uniquely identifies the commit, so it can deterministically stand in for
`artifact_id`. LLMs frequently omit `artifact_id` because they reason
"sha is the id". The engine should auto-derive `artifact_id` from `sha`
when type=commit and `artifact_id` is missing — this matches the lenient-
spelling pattern of tickets 19 (record/canonical union) and 21 (uri
suffix matching).

## Expected behavior

`RecordArtifactSchema` accepts an artifact of `type: "commit"` with `sha`
present and `artifact_id` missing — it fills `artifact_id = "commit-<sha>"`
deterministically before validation. Similarly for `type: "merge-record"`
with no `artifact_id` (rare but possible). The worker can still emit
`artifact_id` explicitly; the auto-derive only fires when missing.

## Root cause

`RecordArtifactSchema` (lib/engine/envelope_impl/schemas.ts:68-74) requires
`artifact_id` to be present. A worker that emits `{type:"commit", sha}` is
semantically correct but fails the literal schema. The dispatch layer
(ticket 19) added the record/canonical union but did not add the
`artifact_id`-from-`sha` auto-derive that the LLM emission pattern
requires.

## Fix

Add a `z.preprocess()` (or a transform inside the schema) that fills
`artifact_id` from `sha` for `type: "commit"` records, before the literal
validation. Use a stable derived id (`commit-<sha>`) so downstream
`allEvidenceResolved` (ticket 21) and the audit log can join the
artifact_id back to the commit SHA.

Also generalize for `type: "merge-record"` if a merge record without
artifact_id ever shows up (forward-compat).

Add a unit test in `tests/engine/envelope.test.ts` (or a new
`tests/engine/schemas.test.ts`) covering:
- `{type:"commit", sha:"abc..."}` without artifact_id → auto-fills
  `artifact_id = "commit-abc..."`.
- Explicit `artifact_id` is preserved.
- `RecordArtifactSchema` still rejects a commit without `sha` (a commit
  record without a SHA is meaningless).

## Source location

- `lib/engine/envelope_impl/schemas.ts` — `RecordArtifactSchema` +
  `OutputArtifactSchema` preprocess.
- `tests/engine/envelope.test.ts` (or new `tests/engine/schemas.test.ts`)
  — auto-derive tests.

## Related

- Ticket 19 — added `RecordArtifactSchema` and union. This bug is the
  next link in the chain: LLM emission of `{type, sha}` (no
  `artifact_id`) is the natural pattern after the union fix.
- Ticket 23 — fixed empty `implement_analysis`. Held clean in run17
  (the envelope's `implement_analysis` is fully populated; the new
  defect is *only* in `output_artifacts[0]`).
