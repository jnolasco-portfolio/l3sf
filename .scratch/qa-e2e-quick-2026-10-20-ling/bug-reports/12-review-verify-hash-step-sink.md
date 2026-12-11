# Bug report 12 — review/verify prompts demand hashes no wired tool can compute

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (ticket 03, verify dispatch), 2026-10-20
**Severity:** medium (the step budget was spent on an impossible computation; verification never reached a verdict)
**Status:** FIXED+MERGED — fix `75cadeb`, merge `b53ae7e` (`review-verify-hash-step-sink/01`, gates 1713/1713, two-axis review clean after fold-ins)

## What happened

The verify dispatch at step 8 reported "All 10 tests pass (AC-1 through AC-7 all exercised)" — the criteria were exercised. Steps 9-13+ then chased the lockfile `sha256sum`: the inline shell was mangled, the role could not write a helper script (read-only), and no hashing tool is wired. The run hit the 40-step ceiling, and the final envelope claimed `result: "passed"` with a criterion not marked `passed` — refused by the orchestrator's verification contract. Two earlier verify dispatches failed the same way (once proposing T21 with a non-failed result, once claiming `passed`).

The review agent hit the same wall with `content_sha256` and handled it honestly ("no hashing tool is wired in this run, so I cannot compute a genuine `content_sha256` — I'll mark that field transparently rather than fabricate a hash"), but only after spending steps on the attempt.

## Fix

- `l3sf-verify.md` step 4: `dependency_lock_hash` is `null` when the environment cannot compute it, and the write-up artifact's `content_sha256` is omitted (the artifact schema accepts a digest only as a non-empty string, so the write-up ships inline as `content`).
- `l3sf-review.md`: the same inline-content shape for the review artifact, with the digest included only when actually computed.
- Both output-contract examples show the hash-free form.

Review caught that the first draft of the review wording sanctioned `content_sha256: null`, which the artifact schema rejects — the fix names schema-valid shapes instead.
