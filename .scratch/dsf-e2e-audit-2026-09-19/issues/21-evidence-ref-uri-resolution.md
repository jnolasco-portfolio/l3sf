# 21: Evidence refs must resolve to an artifact's uri as well as its id

Refine (and any evidence-carrying transition) rejects a legitimate envelope
when the worker cites the produced artifact by its **uri/path** instead of its
`artifact_id` — e.g. evidence_ref `artifact_id: ".scratch/todo-app/spec.md"`
against an artifact id `artifact-spec-…`. `allEvidenceResolved` matched ids
only, so the whole refinement was refused as "stale evidence" (run14 Phase D
ticket 01). Worker spellings vary run to run; the check must accept either
produced identity (id or claimed uri), otherwise one ref-spelling gambit
rejects the whole ticket cycle.

**Found during E2E 2026-09-21 (run14).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/21-refine-stale-evidence-uri-spelling.md`.

**What to change:**

- `allEvidenceResolved` resolves a ref by exact `artifact_id` OR by
  suffix-tolerant artifact `uri` comparison (scheme/leading-slash stripped);
  refs naming the materialized spec path resolve against the spec artifact.
- Genuinely missing refs still reject (id + uri both absent).

**Blocked by:** None. (run15 will exercise the full Phase D chain; the likely
next frictions are ci/review/verify/merge under the gate.)

**Status:** done

- [x] Uri-spelling resolution with normalization + suffix matching.
- [x] Tests: uri spellings never trip stale evidence; unrelated uri still rejected; id-match unchanged.
- [x] tsc clean; full suite 756/756.