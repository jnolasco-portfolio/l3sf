---
status: accepted
---

# Vocabulary disambiguation: scope, roadmap, and execution phases

L3SF's documentation and codebase use three overlapping vocabularies that share
the word "Phase" but describe different concepts. This collision caused real
drift in the `blocked`-transition documentation (bug 07,
.scratch/qa-e2e-2026-10-16-full/bug-reports/07-blocked-transitions-doc-drift.md)
because a reviewer could not tell from a doc page which vocabulary was
intended.

This ADR introduces precise vocabulary for each concept and deprecates the
overloaded terms.

## Context

Three distinct notions currently all get called "Phase 1" / "Phase 2":

1. **Feature scope** — what the Engine ships today vs. what is deferred to a
   future release. Origin: ADR-0005 ("Phase 1 scope: main-path state machine
   only"). The `phase1` flag on `TransitionDefinition` encodes this notion in
   the type system.

2. **Execution model** — the two-phase tool loop introduced by ADR-0026.
   Phase 1 drives `ToolLoopAgent` with tools; Phase 2 parses a flat schema
   with `Output.object`. This is internal to every subgraph's model call and
   has no relation to feature scope.

3. **Roadmap planning** — future work that may land in a later release.
   Documented in ADRs as "Phase 2" work (e.g. ADR-0006: "Phase 2 work that
   adds the `blocked`-state persistence YAML").

The current state of the docs conflates these. Examples:

- `agents/l3sf-orchestrator.md:28` said "Phase 1: 12-state main path
  (`blocked` deferred)" — wrong on both counts after `ac63f71` (blocked is
  legal, and "Phase 1" refers to the tool loop's phase-1, not feature scope).
- `lib/state-machine.ts:115` has a `phase1` field whose comment says
  "treat it as always-true" — the field encodes feature scope but its name
  collides with execution-phase vocabulary.
- `docs/spec.md:697` writes "invariants marked **[1]** are enforced by Phase 1
  code" — here "Phase 1" means feature scope, but the reader cannot tell from
  the symbol alone.

ADR-0005's Amendment (2026-10-16) already noted that `phase1` is legacy and
always-true, but the field and the surrounding prose remain.

## Decision

### 1. Rename "Phase 1" / "Phase 2" for feature scope → "current scope" /
   "deferred scope"

When we mean "this transition / state / invariant is part of what L3SF ships
today", say **current scope**. When we mean "this was planned but not yet
shipped", say **deferred scope**.

Applied retroactively to existing docs:

- ADR-0005's original body ("Phase 1 ships the main-path state machine...")
  stays as-is; it is the historical record of what was chosen. The Amendment
  section is the correction.
- `docs/spec.md:19` ("Phase 1 / Phase 2 boundaries are marked inline") becomes
  "scope boundaries are marked inline".
- References to "Phase 1 CI" / "Phase 2 CI" become "current-scope CI" /
  "deferred-scope CI".
- `lib/state-machine.ts:115` `phase1` field: keep the field for backward
  compatibility (removing it is a breaking type change across all call sites),
  but rename the field to `scope` and update the comment to say the field is
  retained for future use (currently always true). Update all test names that
  reference "Phase 1 transitions" to "current-scope transitions".

### 2. Rename execution-phase "Phase 1" / "Phase 2" → "tool phase" / "parse
   phase"

The two-phase tool loop is a well-defined internal pattern (ADR-0026). Its
phases have nothing to do with feature scope. Renaming prevents future
confusion:

- `lib/engine/langgraph/typed-tool-loop.ts` JSDoc: "Phase 1" → "tool phase",
  "Phase 2" → "parse phase".
- `lib/engine/langgraph/subgraphs/*.ts` comments: same rename.
- `docs/adr/0026-llama-cpp-primary-inference-runtime.md`: rewrite "Phase 1" /
  "Phase 2" to "tool phase" / "parse phase" throughout.
- `docs/adr/0027-131072-context-window.md`: same rename.
- Prompt files (`lib/engine/langgraph/prompts/*.md`): the `## Corrective
  prompt (phase-2 parse failure)` heading stays (it is the parser's literal
  heading and tests pin it via `role-prompt-sections.ts:37`); surrounding
  prose gets renamed.
- `tests/engine/langgraph/typed-tool-loop.test.ts`: update comments and test
  names that say "Phase 1" / "Phase 2" to "tool phase" / "parse phase".
- `skills/eval-model/SKILL.md`: update description to use "tool phase" /
  "parse phase".

### 3. Rename roadmap-planning "Phase 2" → "deferred scope"

When an ADR or spec section describes work that is *planned but not yet
shipped* (not the two-phase loop, not the current feature boundary), call it
**deferred scope**:

- `docs/adr/0006-intake-happens-before-needs-triage.md:20`: "Phase 2 work
  that adds..." → "deferred-scope work that adds...".
- `docs/spec.md:280`: the § Blocked-State Persistence header already says
  "Phase 2 (reconciled per ticket 06 row 10)". This is the one place where
  "Phase 2" refers to the original deferred-scope plan; keep the historical
  label but add "(now in current scope per ac63f71)" to disambiguate.
- `docs/spec.md:767`: "Phase 2 (reconciled per ticket 06 row 18)" →
  "deferred scope (reconciled per ticket 06 row 18)".
- `docs/spec.md:848` changelog: "documented as Phase 2 deferred" →
  "documented as deferred scope".

### 4. Keep "Phase 1" for the tool loop when unambiguous in local context

Within `typed-tool-loop.ts` and its direct callers, "phase 1" refers to the
tool phase and "phase 2" refers to the parse phase — the surrounding code
makes this clear. The rename in section 2 applies to the *names* but not to
every inline occurrence where the context is already unambiguous; reviewers
should flag cases where the surrounding prose is unclear.

## Consequences

- **Clarity.** Future drift reports (bug 07-style) will be easier to write
  because the vocabulary is stable and each term has a single meaning.
- **Doc pass required.** This ADR is acceptance on the *naming convention*
  only; a follow-up commit applies the renames across ~25 files (code + docs
  + prompts + tests). The ADR records the decision; the rename commit records
  the mechanical change.
- **No behavior change.** Field renames on `TransitionDefinition` are
  cosmetic (`scope` replaces `phase1` with identical semantics); all
  callers continue to pass `true`. The two-phase loop rename is prose-only.
- **Glossary update.** `GLOSSARY.md` gets a new entry for "scope boundary"
  (distinguishing current vs. deferred) and "tool phase" / "parse phase"
  (execution model).

## Considered alternatives

- **Keep "Phase 1" / "Phase 2" and add qualifiers** ("Phase 1 scope",
  "Phase 1 loop"). Rejected: qualifiers compound over time ("Phase 1 scope
  Phase 2 loop" becomes unreadable). Precise terms beat qualified terms.
- **Remove the `phase1` field entirely.** Rejected: breaking type change
  across `TRANSITIONS`, tests, and any downstream consumers. Retain as
  `scope` with a `@deprecated`-style comment pointing at the new vocabulary.
- **Use "v1" / "v2" for scope.** Rejected: implies version numbers that
  don't exist (L3SF has no v1 release yet; "v1" would be ambiguous with
  "v1 of the state machine" vs. "v1 of the tool loop"). "Current scope" /
  "deferred scope" is version-agnostic.

## References

- ADR-0005 — original "Phase 1 scope" decision (historical record, amended
  by this ADR's naming convention).
- ADR-0026 — two-phase tool loop (execution model, now "tool phase" / "parse
  phase").
- Bug 07 (.scratch/qa-e2e-2026-10-16-full/bug-reports/07-blocked-transitions-
  doc-drift.md) — the drift this ADR prevents going forward.
- Commit `d3fc61c` — immediate follow-up that renames the remaining stale
  sites from the bug 07 sweep.
