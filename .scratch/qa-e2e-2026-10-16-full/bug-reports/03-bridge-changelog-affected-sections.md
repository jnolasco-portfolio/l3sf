# Bug: bridge `l3sf_refine` changelog lists unchanged sections as "affected"

**Found during:** qa-e2e-l3sf (Phase B), 2026-10-16
**Component:** `lib/spec-workflow/refine.ts` (`formatChangelogEntry`, ~line 446)
**Severity:** low
**Environment:** off-engine bridge (`bin/l3sf-mcp.ts`), second `l3sf_refine` call over an existing `spec.md`

## Symptom

A re-run of `l3sf_refine` (iter 2) writes a changelog entry whose
`**Affected sections:**` line names all 18 template elements, even though the
entry's own summary reports only `2 refined, 16 lifted`:

```
### [1.0.1] 2026-10-16

**Summary:** Re-refined via the off-engine bridge: 2 refined, 16 lifted.
**Affected sections:** problem_statement, proposed_solution, out_of_scope, user_stories, functional_requirements, non_functional_requirements, testing_strategy, testable_acceptance_criteria, edge_cases, error_handling_requirements, external_dependencies, codebase_anchors, data_and_migration_considerations, security_and_privacy_considerations, observability_requirements, rollback_considerations, applicable_adrs, open_questions
```

## Root cause

`formatChangelogEntry` builds the affected list from `args.diff.map(d => d.element)`
— every element in the diff, including those marked `lifted` (unchanged) and
`appended`. `skills/l3sf-refine/envelope.md:76` defines the field as
"comma-separated `SPEC_ELEMENTS` keys that changed; empty when no sections
changed" and the worked example at `envelope.md:70` shows a short subset.

## Impact

- `lib/refine-spec.ts:parseRefineSpec` reads `affected_sections` off the
  changelog (the value is carried on `ChangelogEntry` in
  `lib/refine-analysis.ts:63`). Any consumer that treats the list as the change
  set gets a false "everything changed" signal.
- Contradicts the entry's own summary line, so the changelog is internally
  inconsistent.

## Fix

Filter the diff to the changed markers (`refined`, `appended`, `dropped`) when
rendering `**Affected sections:**`; keep `lifted` out (empty string / omit the
line when all are lifted).

## Acceptance criteria

- A re-refine whose diff is entirely `lifted` renders an empty (or omitted)
  `**Affected sections:**` line.
- Only `refined` / `appended` / `dropped` elements appear in the list.
- `parseRefineSpec` round-trips the entry.

## Links

- `lib/spec-workflow/refine.ts:440-450`, `lib/refine-spec.ts:252-280`
- `skills/l3sf-refine/envelope.md:70,76`

## Resolution

Fixed in `6d61790` (`fix(spec-workflow): list only changed sections in the
refine changelog`). `formatChangelogEntry` filters out `lifted` entries before
rendering `**Affected sections:**`; a re-refine that changes 2 of 18 sections now
lists 2. Pinned by
`tests/spec-workflow/refine.test.ts` → "re-refine changelog lists only changed
sections, not lifted ones" (asserts `lifted > 0`, `affected.length === refined`,
and `affected + lifted === 18`).
