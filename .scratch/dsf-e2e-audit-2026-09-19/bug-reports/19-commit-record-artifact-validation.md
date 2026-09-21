# Bug report: implement worker's commit record failed schema validation

## Summary

First fully-working implement dispatch (ticket 18 gate fix): the worker ran
in the harness, wrote the files, committed, and emitted a *commit record*
artifact — and the dispatch refused it with
`ENVELOPE_VALIDATION_FAILED — output_artifacts.0: Invalid input`. The gate
worked exactly as designed (it even blocked a non-allow-listed pipe command
`git show … | head -20`, which the worker recovered from without aborting).

Observed 2026-09-21 E2E run12 Phase D ticket 01:
`033-dispatch.stderr` emit a refusal whose stdout carried the worker envelope:
```
output_artifacts: [{
  "type": "commit",
  "artifact_id": "commit-34ad442eed538fb8d90feeff210a0210340f19dd",
  "uri": "file:///tmp/capstone-todo/.git/refs/heads/master",
  "description": "Implementation commit for ticket 01 …"
}]
```

## Expected behavior

A commit record is a legitimate implement result: the commit sha is the
artifact identity, and there is no content hash to claim (the blob isn't a
discrete file the engine archives). The envelope must accept it.

## Root cause

`OutputArtifactSchema` was a two-variant union: canonical (requires
`content_sha256` + `created_at`) and inline (requires inline `content`,
`uri`/`content_sha256`/`created_at` optional). A commit record has **neither**
inline content **nor** a content hash → both variants rejected it. (Relaxing
the canonical variant also silently re-classified inline artifacts as
canonical: zod strips unknown keys before a `superRefine` can see them, so
core artifacts containing `schema union overly strict for record artifacts`.)

Attempted fix removed the guard; reordering/refine variants cannot recover the
stripped `content`.

## Fix

Keep canonical strict (`uri`+`content_sha256`+`created_at`) and add a third,
explicit `RecordArtifactSchema` for `commit` / `merge-record` types (uri and
hash optional, `description` allowed). Union order inline → record → canonical;
a hashing artifact still matches canonical, inline content still matches
inline, and record shapes match the record variant. Supporting change: gate
allow-lists gained `cat`/`head`/`tail`/`grep` for implement / verify / merge /
ci so read-only display inside command pipes (a normal worker habit) doesn't
hard-stop the run.

## Source location

- `lib/engine/envelope_impl/schemas.ts` — `RecordArtifactSchema` added;
  union order changed; canonical contract restored.
- `lib/engine/harness-permissions.ts` — display-tool allow-list entries.
- `tests/engine/envelope.test.ts` — regression test with the exact run12
  artifact shape.
- `tests/engine/harness-gate.test.ts` — display-tool + pipeline assertions.