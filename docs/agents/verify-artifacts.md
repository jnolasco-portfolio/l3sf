# Verify artifacts (scratch convention)

Where the Verify Sub-agent writes UI/API evidence, who reads it, and how it ties back to the envelope.

## Path

`.scratch/<feature>/verify/<ac-id>/`

One directory per acceptance criterion. The verifier creates the directory; the orchestrator and human reviewers read from it.

## Layout

```
.scratch/<feature>/verify/<ac-id>/
  command.sh         # exact shell command(s) that exercised the AC
  screenshot.png     # UI capture (when kind=screenshot)
  console.txt        # console observation (when kind=console)
  network.har        # network capture (when kind=network)
  trace.zip          # Playwright trace (when kind=trace)
  summary.md         # 1-paragraph write-up: what was verified, why it passed/failed
```

Files are written only when the matching `kind` is set on the corresponding `evidence_refs[]` entry. Files outside the conventional names are allowed but should be cited in `summary.md`.

## Binding to the envelope

Each evidence reference in `verification_analysis.acceptance_criteria_results[].evidence_refs[]` has:

- `artifact_id` — opaque string. Conventionally `verify-<ac-id>-<kind>` (e.g. `verify-ac-001-screenshot`).
- `kind` — one of `screenshot | console | network | trace | command | artifact`. Optional in the schema; set whenever the evidence type is unambiguous.

The verifier writes the artifact file at the known scratch path and references it by `artifact_id`. The orchestrator reads by path, not by file contents.

## `not_run` and `blocked` artifacts

- A `not_run` criterion has no `.scratch/<feature>/verify/<ac-id>/` directory (nothing was run).
- A `blocked` criterion has a `summary.md` only, recording the environment reason. No screenshots, no console output.

## Hygiene

- Working tree stays untouched. The verifier reaches the browser only through `bash` and writes evidence into `.scratch/`.
- `.scratch/` is not committed. The orchestrator does not stage it.
- Trace files can be large. Capture a size note in `summary.md`; do not embed binary content in the envelope.

## Related

- `lib/engine/langgraph/prompts/dsf-verify.md` — procedure and hard rules.
- `lib/verify-analysis.ts` — schema for the envelope; `EvidenceRef` carries the `kind` field.
