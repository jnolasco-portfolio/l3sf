# Bug report: refine T06 still rejected — evidence_refs cite the input issue file path, not just produced artifacts

## Summary

Phase D ticket 01 interrogated on run16 (2026-09-21, 09:37:38Z → 09:43:22Z):
refine worker for `01-project-bootstrap-express-skeleton-with-healthz` wrote
the spec correctly (gate allowed `.scratch/todo-app/spec.md`) but the T06
envelope cited **two** evidence_refs:

```
[
  { "artifact_id": "spec-01-project-bootstrap-v1.0.0" },
  { "artifact_id": "/tmp/capstone-todo/.scratch/todo-app/issues/01-project-bootstrap-express-skeleton-with-healthz.md" }
]
```

The orchestrator's `allEvidenceResolved` correctly resolved the first ref to
the produced spec (ticket 21's uri-spelling matcher), but the second ref —
the full path to the **input ticket file** — does not resolve to any
`output_artifact` in this `agent_result` (the refine worker only produced
the spec, not the ticket). The dispatch was rejected:

```
DISPATCH_REJECTED — transition T06 references stale evidence: some
evidence_refs do not resolve to artifacts produced in this agent_result
```

run16 retried refine once (`031-dispatch.stderr`, same refusal), then the
human-gate auto-approved, then T11 implement failed with a separate defect
(see bug-report 23). Ticket 21 fixed the *resolver* but didn't fix the
*worker discipline*: a worker is still free to cite a file it only *read*.

run14 cleared T06 by luck (the worker happened to cite only its spec
artifact id); run16's worker cited the issue-file path too and tripped the
check. Worker emissions vary run to run; the prompt must encode the
discipline so the spelling is deterministic.

## Expected behavior

`evidence_refs[]` cites artifacts **produced** by this dispatch (i.e. rows
of `output_artifacts[]`), not files merely read for context. The input
ticket path is the most common mis-cite — refine reads it but does not
produce it.

## Root cause

`agents/dsf-refine.md` step 8 instructs the worker to "reference [the spec
artifact] in `evidence_refs[]`" but does not explicitly forbid citing the
input ticket. The engine's `allEvidenceResolved` (ticket 21) is correct —
the bug is upstream: a poorly-prompted worker.

## Fix

Add a Hard rule to `agents/dsf-refine.md` forbidding evidence_refs that
point at non-produced artifacts (with the input ticket as the canonical
example). Add an audit test in `tests/agent-frontmatter-audit.test.ts` that
asserts the discipline sentence is present in every refine/implement agent
body.

The dispatch engine itself remains strict: refs that don't resolve to a
produced artifact still reject. (We do *not* silently strip them — the
worker must produce the right refs in the first place.)

## Source location

- `agents/dsf-refine.md` — add Hard rule.
- `tests/agent-frontmatter-audit.test.ts` — assert prompt contains the
  discipline sentence.

## Related

- Ticket 21 (uri-spelling resolution): `allEvidenceResolved` correctly
  accepts uri spellings when the artifact is produced; this bug is the
  orthogonal worker-side failure of citing a non-produced file.
