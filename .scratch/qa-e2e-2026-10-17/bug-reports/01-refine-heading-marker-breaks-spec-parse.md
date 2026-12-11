# Bug 01: Refine prompt's `_(researched)_` heading marker breaks the spec section parser and blocks T06

**Severity:** High

**Discovered in:** live C5 drift-probe setup (`l3sf dispatch 03 --feature=list-ux`, 2026-10-17, `/tmp/qa-todo-app`)

## Repro

1. Ticket `03-fr-1-*` at `ready-to-spec` in a spec-less feature (`list-ux`).
2. `l3sf dispatch 03 --feature=list-ux` — triage T02 passes; dispatch routes to
   the live Refine Sub-agent (no durable spec at iter, so the ADR-0020
   fast-forward does not apply).
3. The Refine Sub-agent writes `.scratch/list-ux/spec.md`. Following the
   prompt instruction "Embed `recommendations` into `## Proposed Solution`
   (with `_(researched)_` marker)" (`lib/engine/langgraph/prompts/l3sf-refine.md`
   step 4), the model annotates the **heading line**:
   `## Proposed Solution _(researched)_`.
4. Dispatch refuses:
   `{"kind":"refused","refusalCode":"SPEC_METADATA_MISMATCH","message":"transition T06 requires the spec at \".scratch/list-ux/spec.md\" to match refine_analysis; file is missing required sections: proposed_solution"}`
5. Ticket stays `ready-to-spec`; the freshly written spec.md is unusable. Every
   retry produces the same conflict because the prompt keeps instructing the
   marker onto the heading.

## Root cause

Contract conflict between two L3SF surfaces:

- **Prompt** (`l3sf-refine.md` step 4 + marker legend): legend item
  "`_(researched)_` — grounded by the `l3sf-research` sub-skill (ADR-0017)"
  invites the model to put the marker inside section headings.
- **Parser** (`lib/ticket-file.ts` / `lib/refine-spec.ts` section extraction,
  `SPEC_SECTION_HEADINGS` matching): heading names are matched exactly; a
  suffixed heading (`Proposed Solution _(researched)_`) does not map to the
  `proposed_solution` element, so the 18-section completeness gate and
  `SPEC_METADATA_MISMATCH` fire.

The spec-marker vocabulary is defined for **inline content lines** (ADR-0014
`_(lifted)_` / `_(refined)_` / `_(appended)_` / `_(dropped)_` markers live on AC
list lines), not headings.

## Impact

- Any feature where `l3sf-research` produces recommendations blocks T06.
- The failure loops: refine rewrites the spec with the same corrupted heading.
- First observed live on this sweep — no regression test pins the heading-name
  contract against the prompt's marker vocabulary.

## Suggested fix

Prompt-file edit (writing-for-agents gate):

1. In `l3sf-refine.md` step 4, state where the marker goes: embed research
   `recommendations` under `## Proposed Solution`, marking the **first body
   line** of the section with the inline marker `_(researched)_`; never append
   the marker to the `## ` heading line.
2. Fold the marker legend line into the same placement rule (one source of
   truth) instead of leaving a bare list entry.
3. Prune any adjacent prose that restates the heading-marker phrasing.

No parser change — the exact heading contract is correct and load-bearing.

## Related

- Family resembles the 2026-09-19 spec/section bugs and the 2026-10-16-full
  heading-rename fix (`Goals and Non-Goals` → `Out of Scope`): prompt-side
  naming drifting from `SPEC_ELEMENTS`' parser contract.
