# 02: A ticket's checklist renders its own group's criteria

**What to build:** A ticket names the group of criteria it owns, and its `- [ ]` checklist is the render of that group's criteria rather than of the whole spec's list. The engine resolves the ticket's group pointer against the spec and renders the group. A ticket with no pointer, or a pointer that names no group in the spec, keeps today's behaviour: the full list.

**Source:** ADR-0031 § 2 and § 3.

**Where:** the checklist render and its update computation in `lib/ticket-file.ts` (`renderAcceptanceChecklist`, `computeAcceptanceChecklistUpdate`), the ticket's preamble field parsing, and the T06 render call in `lib/engine/verbs/dispatch.ts`.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] A ticket carries its group as a pointer in the Y-shape preamble, in the same shape the other preamble fields use, and the pointer names one group id.
- [ ] The engine reads the pointer and renders the named group's active criteria into the ticket's `- [ ]` checklist, in the group's document order.
- [ ] A ticket with no pointer renders the spec's full active list, exactly as it does today.
- [ ] A ticket whose pointer names a group that is not in the spec renders the spec's full active list, and does not fail the render.
- [ ] The replace mode writes the group's criteria; the append mode writes the existing body items plus the group's criteria that are not already present, and preserves existing items and their `- [x]` marks.
- [ ] The `### Dropped` subsection carries the group's dropped criteria, and is omitted when the group has none.
- [ ] The T06 render audit note names the group it rendered, and still names the spec version, the acceptance-criteria version, and the active and dropped counts.
- [ ] A spec without groups produces today's render for every ticket, unchanged, and the render's output is byte-identical to what it produced before the change.
- [ ] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.
