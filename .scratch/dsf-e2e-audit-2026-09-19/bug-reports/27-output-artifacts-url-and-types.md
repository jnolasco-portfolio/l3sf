# Bug report: implement worker emits extra artifact rows with `url` instead of `uri` and missing `content_sha256`/`created_at`

## Summary

Phase D ticket 01 implement on run18 (2026-09-21 17:56:32Z): the worker
emitted **3** `output_artifacts` rows — a commit record plus a "diff" row
and a "commit_message" row:

```json
{
  "output_artifacts": [
    { "type": "commit", "artifact_id": "commit-ffb5...", "url": "..." },
    { "type": "diff",   "artifact_id": "diff-ffb5...",   "url": "..." },
    { "type": "commit_message", "artifact_id": "commit_message-ffb5...", "url": "..." }
  ]
}
```

The dispatch refused:

```
ENVELOPE_VALIDATION_FAILED — output_artifacts.1: Invalid input;
output_artifacts.2: Invalid input
```

Two independent spelling problems in the same envelope:

1. **`url` instead of `uri`.** `RecordArtifactSchema` and
   `CanonicalOutputArtifactSchema` both expect `uri` (the spec
   vocabulary). The LLM used `url`, a synonym.
2. **Unsupported `type` values for non-record artifacts.** The schema's
   `RecordArtifactSchema` accepts only `commit` and `merge-record`. The
   `diff` and `commit_message` types must round-trip through
   `CanonicalOutputArtifactSchema` (which requires
   `content_sha256` + `created_at`) or `InlineOutputArtifactSchema`
   (which requires `content`). The worker emitted neither, so the union
   rejected rows 1 and 2.

Ticket 24 fixed the case where a worker emits `{type, sha}` without
`artifact_id` (auto-derives `commit-<sha>`). This bug is the next link:
**rows that aren't record types but should be**, and **a field-name
synonym**.

## Expected behavior

- `output_artifacts[].url` is accepted as an alias for `output_artifacts[].uri`.
- `type: "diff"` and `type: "commit_message"` are accepted as `commit`-adjacent
  record types (no `content_sha256` / `created_at` required; `uri` only).

## Fix

- `RecordArtifactSchema`: pre-process `input.url → input.uri` if `uri` is
  missing and `url` is present (symmetric to the `artifact_id` derive).
- Extend `RecordArtifactSchema.type` to include `diff` and `commit_message`
  (still no `content_sha256` / `created_at` required).
- Test: `tests/engine/envelope.test.ts` — assert a `diff` row with `url`
  parses and `uri` is the synthesized alias.

## Source location

- `lib/engine/envelope_impl/schemas.ts` — `RecordArtifactSchema`
  preprocess extension.
- `tests/engine/envelope.test.ts` — alias + extended-type tests.

## Related

- Ticket 24 — `artifact_id` derive from `sha`. This bug is the same
  defensive pattern over different field names (`url` → `uri`) and a
  type union extension.
