# 03: The ticket producers cut tickets from the groups and write the pointer

**What to build:** When the spec groups its criteria by requirement, the ticket producers cut one ticket per group and write the group's id as the ticket's pointer. When the spec has no groups, they cut exactly as they do today from the functional requirements and user stories, and write no pointer. Both producers use the engine's own parser and renderer, so the bridge and the engine cannot disagree about which criteria a group holds.

**Source:** ADR-0031 § 5.

**Where:** the off-engine bridge's slicer and writer in `lib/spec-workflow/to-tickets.ts`, and the `dsf-to-tickets` skill's contract in `skills/dsf-to-tickets/SKILL.md`.

**Blocked by:** 01, 02

**Status:** ready-for-agent

- [ ] A grouped spec yields one ticket per group, numbered from `01` in document order, each ticket's title and excerpt naming the group's requirement.
- [ ] Each ticket from a grouped spec carries the group's id as its pointer.
- [ ] A ticket cut from a group carries that group's criteria in its `- [ ]` checklist — the same render the engine produces for the same group, not a second implementation of it.
- [ ] An ungrouped spec yields exactly the tickets it yields today, with the same numbering, the same titles and the same checklist, and no pointer.
- [ ] A spec whose criteria section is absent yields tickets with no checklist and no pointer, as today.
- [ ] Re-running the bridge on the same spec writes the same tickets: same count, same numbering, same content.
- [ ] The skill's contract states that a grouped spec is cut one ticket per group and that the ticket carries the group's id, and that an ungrouped spec is cut from the functional requirements and user stories as before.
- [ ] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.
