# 05: Surface worker stderr tail when envelope extraction fails

When the opencode worker exits with an infra-class error (rate limit, cooldown, model error), opencode prints the cause to **stderr** but stdout stays empty. The dispatch primitive then reports only the stdout-scan result:

```
ENVELOPE_EXTRACTION_FAILED — dispatch(triage): ENVELOPE_EXTRACTION_FAILED — no opencode text events found
```

The real cause is invisible without re-running the worker by hand. Bug report: `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/05-worker-stderr-dropped.md`.

**What to build:**

1. In `lib/engine/dispatch.ts:runAgent`, on the `ENVELOPE_EXTRACTION_FAILED` / `ENVELOPE_VALIDATION_FAILED` branch, include a bounded tail (last ~400 chars) of `result.stderr` in the `DispatchError` reason (or on `cause`).
2. Keep the existing stdout-scan `reason` as the primary text so current tests / parsers that match on the code string keep working.
3. Add a dispatch test where a fake spawner returns empty stdout + a rate-limit stderr and asserts the refused reason contains a stderr snippet.
4. Do not change the refusal code — `ENVELOPE_EXTRACTION_FAILED` stays.

**Blocked by:** None.

**Status:** done

Landed as `7d0cb92` (feat(dispatch): surface worker stderr tail on envelope extraction failure). All 718 tests pass; three pre-existing unrelated typecheck errors remain in `tests/engine/providers/opencode.test.ts`.

- [ ] `DispatchError` reason for extraction failure includes a bounded worker-stderr tail.
- [ ] Refusal code unchanged (`ENVELOPE_EXTRACTION_FAILED`).
- [ ] Dispatch test asserts the stderr snippet appears in the failure reason.
- [ ] Bug report referenced from PR description.