# 03: State the resolved-library embed shape in refine's research-embedding step

**What to build:** Refine's prompt says "Embed `external_dependencies` into `## External Dependencies`" without a render shape, so the live agent reduces structured research entries (`name`, `version`, `context7_id`, `surface`) to prose. The resolved-library reader (`RESOLVED_LIB_IN_SPEC_PATTERN`) then never matches, `**Resolved Libraries:**` never renders on tickets, and implement/review lose the pinned API surface. Fix = fold the exact bullet shape into step 4's embed clause (writing-for-agents gate). Prompt-file edit only.

**Spec:** `.scratch/qa-e2e-2026-10-17/spec.md` (#01-family)

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `l3sf-refine.md` step 4 states the render shape: one bullet per resolved entry as `- <name>@<version> (<context7_id>)`, exactly the shape the resolved-library reader parses; unresolved/note content stays as prose that the reader ignores
- [x] `npm test` passes (no schema/pin changes)
- [x] Live verify: a re-refined spec whose research resolves a library carries the `- name@version (...)` bullet and the ticket preamble renders `**Resolved Libraries:**` non-empty

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `b148f82` (fix(refine-prompt): state the resolved-library embed shape in step 4). The acceptance criteria were verified against the current tree.
