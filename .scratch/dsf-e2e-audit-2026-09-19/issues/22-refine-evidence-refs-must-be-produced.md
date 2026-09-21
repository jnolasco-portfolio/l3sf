# 22: Refine worker cites non-produced evidence (input ticket path) → T06 stale-evidence refused

Phase D ticket 01 refine on run16 (2026-09-21 09:37Z) emitted an envelope
with `evidence_refs`:

```
[
  { "artifact_id": "spec-01-project-bootstrap-v1.0.0" },            ← ok
  { "artifact_id": "/tmp/.../issues/01-project-bootstrap-...md" }   ← stale
]
```

The second ref points at the **input ticket file** the worker read but did
not produce. `allEvidenceResolved` (ticket 21) correctly rejects it because
the ticket path is not in this `agent_result`'s `output_artifacts`. The
dispatch then refused T06 with `DISPATCH_REJECTED — stale evidence`.
Worker emissions vary run to run; run14 happened to cite only the spec and
passed, run16 cited both and was rejected.

**Found during E2E 2026-09-21 (run16).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/22-refine-cites-input-issue-as-evidence.md`.

**What to change:**

- `agents/dsf-refine.md` — add a Hard rule forbidding non-produced
  evidence_refs; specifically call out the input ticket path as the
  canonical mis-cite.
- `tests/agent-frontmatter-audit.test.ts` — assert the refine prompt
  contains the discipline sentence.
- The dispatch engine stays strict: do *not* silently strip unresolvable
  refs. The worker must produce the right refs.

**Blocked by:** None. (Phase D chain needs this clear before implement
can run for ticket 01; phase C and the earlier transitions are clean.)

**Status:** done

- [x] Hard rule in `agents/dsf-refine.md`.
- [x] Audit test asserts the discipline sentence is in the prompt body.
- [x] tsc clean; full suite green (754/754 → 754+N).
