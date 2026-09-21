# 19: Accept commit/merge record artifacts + allow the read-only display surface

The run-12 implement dispatch got refused by
`ENVELOPE_VALIDATION_FAILED — output_artifacts.0: Invalid input`. The fix is
two-part:

**Record artifacts.** The output artifact union only accepted canonical
(`uri`+`content_sha256`+`created_at`) or inline (`content`) shapes. A commit /
merge record carries the git sha as its identity and has no content hash
(a `uri` pointing at `.git/refs/heads/master`). Relaxing canonical silently
broke the inline/canonical split (zod strips unknown keys before superRefine),
so instead: canonical stays strict, plus an explicit
`RecordArtifactSchema` for `commit` / `merge-record` (uri/hash optional,
`description` allowed), union order inline → record → canonical.

**Read-only display tools under the gate.** The worker's natural
`git show HEAD:tests/bootstrap.sh | head -20` was hard-refused (`head` not in
the implement allow-list). `cat`/`head`/`tail`/`grep` are read-only inspection
tools every active role legitimately uses inside pipes; add them to implement /
verify / merge / ci.

**Found during E2E 2026-09-21.** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/19-commit-record-artifact-validation.md`.

**Blocked by:** Nothing.

**Status:** done

- [x] `RecordArtifactSchema` for commit / merge-record; canonical contract restored.
- [x] Regression test with the exact run12 artifact shape.
- [x] Gate display-tool allow-list (implement / verify / merge / ci) with pipeline tests.
- [x] tsc clean; full suite 754/754.