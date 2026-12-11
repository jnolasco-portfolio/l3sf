---
name: l3sf-to-spec
display_name: To Spec
description: Synthesize the current conversation into a refined, durable spec at .scratch/<feature>/spec.md. Writes intent.md as a draft, then auto-invokes l3sf-refine to produce the 18-section spec.md (ADR-0020).
disable-model-invocation: true
---

# To Spec

Synthesize the context and codebase into a specification.

**Provenance:** a vendored, modified fork of mattpocock's `to-spec` skill (upstream https://github.com/mattpocock/skills), customized for the Local LLM Software Factory (L3SF). Not kept in sync with upstream; treat local edits as the source of truth.

## Preconditions

Before step 4 (auto-invoke refine), verify the current harness exposes the engine tool surface this skill depends on:

- **`skill_run`** — required to invoke `l3sf-refine`.

If the precondition check fails, refuse with a single sentence naming the missing tool and pointing at the engine invocation path (`l3sf run --prompt <text>` or `l3sf tui`). Do not hand-execute refine's procedure; do not produce `spec.md` from this skill when the engine surface is absent. See `docs/agents/off-engine-skill-contract.md`.

## Standalone contract (off-engine invocation)

When invoked outside `l3sf run` / `l3sf tui` — i.e. by a generic agent harness that lacks the engine tool surface — this skill's contract is deliberately reduced:

- Writes `.scratch/<feature>/intent.md` only. Does **not** auto-invoke `l3sf-refine`.
- Does **not** produce `spec.md`. The durable spec is an Engine output; off-engine writes cannot carry its provenance (T06 transition, refine envelope, research envelope).
- The Q1-B contract holds: grounded content where known, `TBD — to be filled by refine: <one-line question>` elsewhere.
- An off-engine consumer that wants the full chain must use `l3sf run --prompt` or `l3sf tui`; `intent.md` alone is not a specification.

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
- **Criteria section shape**: `## Testable Acceptance Criteria` may hold one `### ` subsection per requirement, headed by that requirement's id — `### FR-1 — CLI add` — with that requirement's criteria under its own subsection (ADR-0031). The refine bridge carries those subsections into the durable spec unchanged in structure, and the ticket producer cuts one ticket per group. A criteria section with no subsections is also valid (a flat spec, one ticket per requirement, no pointer); group the section when the requirements map to separable slices.

**Q1-B contract:**
- Write content where grounded.
- Use `TBD — to be filled by refine: <one-line question>` where silent.

### 4. Auto-invoke l3sf-refine
Immediately run `skill_run('l3sf-refine', { source_path: 'intent.md', feature, spec_path: 'spec.md' })`. Refine runs the research phase and writes the durable `spec.md`.

Forward refine's `spec_path` and `spec_version` in the envelope. If refine returns T07 (`needs-info`), propagate the reason.

## Hard rules

- **Output Paths**: Write draft to `intent.md` and durable spec to `spec.md`. Create the feature directory if missing.
- **Content**: Include only frontmatter, title, and the 18 sections. (Status, audit, and AC checklists are for tickets, not specs).
- **No Omissions**: Every section heading from `SPEC_SECTION_HEADINGS` must be present.
- **No Fabrications**: Use TBD markers for silent areas.
- **Auto-chain**: Every successful run must invoke `l3sf-refine`.
- **Precondition refusal**: When `skill_run` is not exposed by the current harness, refuse before step 4 with a single sentence naming the missing tool and pointing at `l3sf run --prompt <text>` / `l3sf tui`. Do not hand-execute refine; do not write `spec.md` from this skill.
- **Non-interactive**: Requires `--feature` and `--conversation`. Prepend AI-disclaimer to side effects.

## Reference docs

- `lib/refine-analysis.ts` — The 18-section template (`SPEC_ELEMENTS`).
- `docs/adr/0016`, `0017`, `0018`, `0020`, `0031` — Spec rationale, auto-chaining, and slice-scoped criteria.
- `skills/l3sf-refine/SKILL.md` — The refine skill.
- `GLOSSARY.md` — Verbatim domain terms.
