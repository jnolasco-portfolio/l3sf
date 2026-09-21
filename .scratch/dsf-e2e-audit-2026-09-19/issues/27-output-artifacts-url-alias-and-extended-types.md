# 27: `output_artifacts` accept `url` alias for `uri`; extend record types to include `diff` and `commit_message`

Phase D ticket 01 implement on run18 (2026-09-21 17:56:32Z) emitted 3
output_artifacts rows: `commit`, `diff`, `commit_message`. Rows 1 and 2
were rejected by the union because:

- they used `url` instead of `uri` (a vocabulary synonym the LLM
  naturally reaches for), and
- their types (`diff`, `commit_message`) aren't in
  `RecordArtifactSchema`'s `["commit", "merge-record"]` enum, so they
  fall through to `CanonicalOutputArtifactSchema` which requires
  `content_sha256` and `created_at` (neither present).

The fix mirrors ticket 24's defensive pattern:

1. Pre-process `input.url → input.uri` if `uri` is missing.
2. Extend `RecordArtifactSchema.type` to include `"diff"` and
   `"commit_message"` — both commit-adjacent records that don't need
   `content_sha256`/`created_at`.

**Found during E2E 2026-09-21 (run18).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/27-output-artifacts-url-and-types.md`.

**What to change:**

- `lib/engine/envelope_impl/schemas.ts` — `RecordArtifactSchema`
  preprocess:
  - `url` → `uri` alias.
  - `type` enum: `commit | merge-record | diff | commit_message`.
- `tests/engine/envelope.test.ts` — alias + extended-type regression
  tests.

**Blocked by:** None. (Depends on ticket 24 — already done.)

**Status:** open — to be filed together with the next fix commit.
