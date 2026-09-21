# 15: Classify provider-exhaustion banners on stderr as RATE_LIMITED

When the provider is exhausted, opencode prints "All models exhausted: N routes
checked (... rate-limited or on cooldown ...)" to **stderr** while stdout stays
empty. `isRateLimitedOutput` only scans stdout, so the extraction fails with an
`ENVELOPE_NOT_FOUND`-class reason ("no opencode text events found") and the
caller never sees the actionable "wait for rate limits" guidance.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B,
intake 01: `ENVELOPE_EXTRACTION_FAILED — no opencode text events found; stderr:
All models exhausted: 35 routes checked (19 rate-limited or on cooldown ...
)`). Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/15-stderr-rate-limit-banner.md`.

**What to build:**

1. In `lib/engine/dispatch.ts`, when extraction yields no envelope and
   `isRateLimitedOutput(result.stderr)` is true, throw a `RATE_LIMITED`
   DispatchError with the stderr tail appended (mirrors the stdout detection
   in `extractEnvelope`).
2. Add regression tests in `tests/engine/dispatch.test.ts`:
   - empty stdout + rate-limit banner on stderr → `RATE_LIMITED`, message
     carries the stderr tail,
   - empty stdout + ordinary stderr → still `ENVELOPE_EXTRACTION_FAILED` with
     the stderr tail.
3. Update ADR-0010 to note that rate-limit detection also covers stderr.

**Blocked by:** None.

**Status:** done

- [x] Stderr rate-limit banners are classified `RATE_LIMITED`.
- [x] Ordinary stderr keeps `ENVELOPE_EXTRACTION_FAILED` with its tail.
- [x] Regression tests added.
- [x] ADR-0010 updated.
- [x] Bug report referenced from PR description.