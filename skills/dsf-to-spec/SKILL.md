---
name: dsf-to-spec
display_name: To Spec
description: Synthesize the current conversation into a refined, durable spec at .scratch/<feature>/spec.md. Writes intent.md as a draft, then auto-invokes dsf-refine to produce the 18-section spec.md (ADR-0020).
disable-model-invocation: true
---

# To Spec

Synthesize the context and codebase into a specification.

**Provenance:** A modified fork of matt-pocock's `to-spec`. Local edits are the source of truth.

## Process

### 1. Explore and resolve
Explore the repo to ground the spec. Use `GLOSSARY.md` terms verbatim.

**Feature name.** Lands at `.scratch/<feature>/intent.md`.
- TUI: Inferred or asked.
- Non-interactive: Required via `--feature <name>`. Missing → fail with `FEATURE_REQUIRED`.

### 2. Sketch seams
Sketch testing seams. Prefer existing seams; target the highest seam possible. Present one frontier round with a recommended answer. **Wait for user confirmation of the seam before writing.**

In non-interactive mode, skip this step.

### 3. Write intent.md
Write the draft at `.scratch/<feature>/intent.md`.
- **Frontmatter**: `spec_version: "1.0.0"`, `acceptance_criteria_version: "1.0.0"`.
- **Narrative**: One paragraph title narrative.
- **Sections**: All 18 sections defined in `lib/refine-analysis.ts:SPEC_SECTION_HEADINGS`.

**Q1-B contract:**
- Write content where grounded.
- Use `TBD — to be filled by refine: <one-line question>` where silent.

### 4. Auto-invoke dsf-refine
Immediately run `skill_run('dsf-refine', { source_path: 'intent.md', feature, spec_path: 'spec.md' })`. Refine runs the research phase and writes the durable `spec.md`.

Forward refine's `spec_path` and `spec_version` in the envelope. If refine returns T07 (`needs-info`), propagate the reason.

## Hard rules

- **Output Paths**: Write draft to `intent.md` and durable spec to `spec.md`. Create the feature directory if missing.
- **Content**: Include only frontmatter, title, and the 18 sections. (Status, audit, and AC checklists are for tickets, not specs).
- **No Omissions**: Every section heading from `SPEC_SECTION_HEADINGS` must be present.
- **No Fabrications**: Use TBD markers for silent areas.
- **Auto-chain**: Every successful run must invoke `dsf-refine`.
- **Non-interactive**: Requires `--feature` and `--conversation`. Prepend AI-disclaimer to side effects.

## Reference docs

- `lib/refine-analysis.ts` — The 18-section template (`SPEC_ELEMENTS`).
- `docs/adr/0016`, `0017`, `0018`, `0020` — Spec rationale and auto-chaining.
- `skills/dsf-refine/SKILL.md` — The refine skill.
- `GLOSSARY.md` — Verbatim domain terms.
