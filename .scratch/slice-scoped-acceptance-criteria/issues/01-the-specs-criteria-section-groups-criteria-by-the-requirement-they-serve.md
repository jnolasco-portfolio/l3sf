# 01: The spec's criteria section groups criteria by the requirement they serve

**What to build:** A spec whose `## Testable Acceptance Criteria` section holds one subsection per slice — headed by the id of the requirement the criteria serve, e.g. `### FR-1` — parses into groups. Each criterion knows the group it belongs to, so the rest of the engine can ask "which criteria does this ticket own" instead of "which criteria does the feature have". A spec with no subsections keeps today's shape: one flat list, no groups.

**Source:** ADR-0031 § 1.

**Where:** the acceptance-criteria parser and its types in `lib/ticket-file.ts` (`ParsedAcceptanceCriterion`, `ParsedAcceptanceCriteria`, `parseAcceptanceCriteriaFromSpec`, `extractTestableAcceptanceCriteriaSection`).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A criterion parses with the group id it sits under, and the group's heading text, in addition to its existing text, clean text, provenance marker and dropped flag.
- [ ] A spec whose criteria section has subsections parses into one group per subsection, in document order, each group's criteria in document order.
- [ ] A spec whose criteria section has no subsections parses exactly as it does today: one flat active list, one flat dropped list, no groups, and the active criteria are the same list as before the change.
- [ ] A subsection heading is never parsed as a criterion, and a criterion line inside a subsection is never lost or duplicated by the grouping.
- [ ] The parsed group ids are the headings' leading id-shaped run, so `### FR-1 — CLI add`, `### FR-1 - CLI add`, `### FR-1: CLI add` and `### FR-1—CLI add` all yield the id `FR-1` and the heading text `CLI add`. The id is the leading run of `[A-Za-z0-9_.-]` characters after any markdown emphasis characters are removed; the heading text is the remainder with at most one separator character (`-`, `—`, `–`, `:`) and its surrounding whitespace trimmed.
- [ ] A criterion that carries the dropped provenance marker stays in its group's dropped list, and the group exposes the same active/dropped split the flat parse exposes.
- [ ] The flat view of a grouped spec — every active criterion across every group, in document order — is identical to the flat view the same spec produced before the change.
- [ ] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.
