# 24: Commit-record artifacts must auto-derive `artifact_id` from `sha`

Phase D ticket 01 implement on run17 (2026-09-21 15:39Z) emitted a
well-formed envelope that populated `implement_analysis` correctly
(ticket 23 fix held) but `output_artifacts[0]` was:

```json
{ "type": "commit",
  "uri": "file:///tmp/capstone-todo/.git/HEAD",
  "sha": "1c9813d24e3f0d69ca10a54b0340f4190f2e942b" }
```

— no `artifact_id`. `RecordArtifactSchema` (ticket 19) requires
`artifact_id: z.string().min(1)`; the union tried it, then
`CanonicalOutputArtifactSchema`, both rejected. Dispatch refused T11 with
`ENVELOPE_VALIDATION_FAILED — output_artifacts.0: Invalid input`.

LLMs reason "sha is the id" and frequently emit `{type, sha}` without a
separate `artifact_id`. The engine should auto-derive `artifact_id =
"commit-<sha>"` when type=commit and `artifact_id` is missing — same
defensive pattern as ticket 21 (uri suffix matching).

**Found during E2E 2026-09-21 (run17).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/24-commit-record-missing-artifact-id.md`.

**What to change:**

- `lib/engine/envelope_impl/schemas.ts` — `RecordArtifactSchema` accepts
  `{type:"commit", sha}` without `artifact_id`; auto-derive
  `artifact_id = "commit-<sha>"` deterministically before validation.
- Same for `type: "merge-record"` (forward-compat).
- Tests in `tests/engine/envelope.test.ts`:
  - `{type:"commit", sha:"abc..."}` → derives `commit-abc...`.
  - Explicit `artifact_id` preserved.
  - Commit without `sha` still rejected.

**Blocked by:** None. (Depends on tickets 19, 22, 23 — all done.)

**Status:** done

- [x] Schema preprocess fills `artifact_id` from `sha` for commit/merge records.
- [x] Tests: derive path + preserve explicit + still-reject-no-sha.
- [x] tsc clean; full suite green.
