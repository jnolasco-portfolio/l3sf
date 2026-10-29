# 05: The spec author writes the groups: the refine contract carries them

**What to build:** The spec's criteria section is authored in groups, and the authoring path says so. The intent's criteria section carries the grouping; the refine role states the expectation when it writes the spec's criteria section; the off-engine bridge's refine carries the grouping into the durable spec instead of flattening it. A grouped intent produces a grouped spec.

**Source:** ADR-0031 § 1 and the Consequences section.

**Where:** the refine role's prompt in `lib/engine/langgraph/prompts/dsf-refine.md`, the bridge's refine in `lib/spec-workflow/refine.ts` (`parseIntentSections`, `renderSpec`, `normaliseAcceptanceCriteria`), and the intent contract in `skills/dsf-to-spec/SKILL.md`.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The intent's criteria section may hold one subsection per requirement, headed by the requirement's id, and the bridge's refine carries those subsections into the durable spec's criteria section unchanged in structure.
- [ ] The bridge's refine normalises the criteria lines inside a subsection the same way it normalises them today — a plain `- AC1: …` line becomes a `- [ ] AC1: …` line — and does not flatten a subsection's criteria into the section body.
- [ ] A criteria section with no subsections produces a spec whose criteria section has no subsections, as today.
- [ ] The refine role's prompt states that the criteria section holds one subsection per requirement, headed by the requirement's id, and that every requirement carries at least one criterion under its own subsection.
- [ ] The to-spec skill's contract states the expected shape of the intent's criteria section.
- [ ] The refine role's existing rule that every functional requirement carries at least one acceptance criterion now reads as "under that requirement's own subsection".
- [ ] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.
