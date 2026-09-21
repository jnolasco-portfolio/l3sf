# Bug report: refine T06 rejected for a legit spec — evidence cited by uri

## Summary

Phase D ticket 01 interrogated: the refine worker WROTE the spec (gate-allow
list granted `.scratch/<feature>/spec.md`), then shipped its T06 refinement
envelope citing the produced artifact by **path/uri rather than the exact
`artifact_id` string** (e.g. evidence_ref `artifact_id:
".scratch/todo-app/spec.md"` while the output artifact ids as
`artifact-spec-…`). The engine refused:

```
DISPATCH_REJECTED — transition T06 references stale evidence: some
evidence_refs do not resolve to artifacts produced in this agent_result
```

run14 Phase D ticket 01 (2026-09-21); the run then stopped at the first
ticket. run13's refinement for the same ticket happened to cite the ids and
passed — worker emissions vary; rejecting the class of ref writes a whole run.

## Expected behavior

Evidence resolution accepts an artifact's produced identity in either of the
two spellings a worker naturally emits: the `artifact_id` or the `uri` the
artifact claims (the materialized spec file). A ref that names an artifact's
uri is a legitimate pointer to a real produced artifact — not hallucinated
evidence. Genuinely missing refs must still reject.

## Root cause

`allEvidenceResolved` matched `evidence_refs` to `output_artifacts` by exact
`artifact_id` equality only (lib/orchestrator-decide.ts). Any ref that spelled
the artifact's uri instead of its id → unresolvable → stale-evidence
rejection.

## Fix

`allEvidenceResolved` now resolves a ref by exact `artifact_id` **or** by a
suffix-tolerant match of the artifact's `uri` (scheme + leading slashes
stripped, normalized); `file:///abs/…/spec.md`, `…/spec.md`, and
`.scratch/<feature>/spec.md` all resolve to the same artifact. Unresolvable
refs still reject (test asserts both directions).

## Source location

- `lib/orchestrator-decide.ts` — `allEvidenceResolved` + `evidenceUriKey`.
- `tests/orchestrator-decide.test.ts` — uri-spelling resolution + control
  tests.