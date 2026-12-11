# Spec: Fold the refine prompt's `_(researched)_` marker into a placement rule that matches the spec parser

**Status:** ready-for-agent

## Problem Statement

The Engine's live Refine Sub-agent writes spec.md headings with a `_(researched)_` suffix (e.g. `## Proposed Solution _(researched)_`) because its prompt (`lib/engine/langgraph/prompts/l3sf-refine.md` step 4) tells it to embed research `recommendations` into `## Proposed Solution` "with `_(researched)_` marker". The spec section parser matches headings exactly against `SPEC_SECTION_HEADINGS`, so a suffixed heading does not map to the `proposed_solution` element. T06 then refuses with `SPEC_METADATA_MISMATCH` ("file is missing required sections: proposed_solution") every time a researched feature refines — the agent cannot recover because the prompt keeps instructing the marker.

Full evidence: `.scratch/qa-e2e-2026-10-17/bug-reports/01-refine-heading-marker-breaks-spec-parse.md`.

## Solution

Fix the prompt wording so the inline marker lands on body content, not on the `## ` heading line. One placement rule, stated at both instruction sites (step 4 and the marker legend).

## User Stories

1. As an operator, I want a researched feature's T06 to apply cleanly, so that refine does not strand every researched ticket at `ready-to-spec`.
2. As an Engine maintainer, I want the refine prompt and the spec parser to agree on where inline markers go, so that prompt vocabulary cannot corrupt parser contracts.
3. As a QA sweep, I want a live refine T06 on a feature with `l3sf-research` recommendations to reach `spec-awaiting-human`, so that the drift probe can run.

## Implementation Decisions

- Edit `lib/engine/langgraph/prompts/l3sf-refine.md` only. No engine code, no parser change — the exact heading contract is load-bearing and correct.
- Step 4's research-embedding sentence states the target explicitly: embed research `recommendations` under `## Proposed Solution`, marking the **first body line** of the section with the inline marker `_(researched)_`; never append the marker to the `## ` heading line.
- The marker legend's `_(researched)_` entry (or the prompt's inline-marker list) carries that placement rule instead of restating it — fold, don't duplicate.
- Prune adjacent stale prose in the same lines touched (the fix may remove a sentence that contradicts the new rule).

## Testing Decisions

- Verify live: re-run the failing refine dispatch on `/tmp/qa-todo-app` ticket `03 --feature=list-ux` (spec deleted) and confirm T06 applies and spec.md headings match `SPEC_SECTION_HEADINGS` exactly.
- Existing prompt frontmatter audit (`tests/agent-frontmatter-audit.test.ts`) must keep passing.

## Out of Scope

- Parser tolerance for suffixed headings (deliberate: exact-match is the contract).
- Refine prompt changes unrelated to marker placement.
- `lib/spec-workflow/refine.ts` lift renderer behavior (off-engine bridge unaffected).

## Further Notes

Discovered by the 2026-10-17 QA e2e sweep during C5 context7 drift-probe setup; routed through the upstream toolchain because L3SF fixes must not fix L3SF through L3SF.
