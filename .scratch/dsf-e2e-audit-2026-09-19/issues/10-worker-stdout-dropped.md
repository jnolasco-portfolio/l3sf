# 10: Append worker stdout tail to extraction-failure reasons and archive raw stdout

When envelope extraction fails, `dispatch` surfaces only the reason and a 400-char stderr tail. The worker's `stdout` — containing the malformed `<agent_result>` emission that failed to parse — is discarded, so every E2E regression requires re-running the model to (hopefully) reproduce the stochastic malformation. This turns a 5-minute diagnosis into a 3-hour hunt.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B, intake 03: `ENVELOPE_EXTRACTION_FAILED — JSON.parse failed: ... expected JSON`). Bug report: `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/10-worker-stdout-dropped.md`.

**What to build:**

1. In `lib/engine/dispatch.ts`, mirror `stderrTailSuffix` with a `stdoutTailSuffix` (last ~400 chars of `result.stdout`) and append it to the extraction-failure `DispatchError` reason.
2. When extraction or validation fails, archive the full worker `stdout` to a file for forensics (e.g. adjacent to the failure or in a `.dsf/` debug dir under the ticket repo). Keep it bounded by the calling path — a single file path is fine.
3. Add regression tests in `tests/engine/dispatch.test.ts`:
   - extraction failure reason includes a `; stdout:` tail when stdout is non-empty,
   - raw stdout is archived to the expected path on failure.
4. Successful dispatches unchanged (no stdout archival/tail addition).

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] `stdoutTailSuffix` added and included in extraction-failure reasons.
- [ ] Full worker stdout archived to a file on extraction/validation failure.
- [ ] Regression tests added.
- [ ] Successful dispatches unchanged.
- [ ] Bug report referenced from PR description.