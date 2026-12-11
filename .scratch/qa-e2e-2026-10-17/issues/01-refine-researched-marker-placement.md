# 01: Fold the refine prompt's `_(researched)_` marker into a placement rule that matches the spec parser

**What to build:** Refine's live Sub-agent keeps writing spec.md heading lines with a `_(researched)_` suffix because the prompt instructs "Embed `recommendations` into `## Proposed Solution` (with `_(researched)_` marker)". The parser matches headings exactly, so T06 refuses (`SPEC_METADATA_MISMATCH`) on every researched feature. The prompt must state the marker placement explicitly: the inline marker goes on the section's first body line, never on the `## ` heading line — with the marker legend and step 4 carrying that one rule instead of duplicating conflicting phrasing.

**Spec:** `.scratch/qa-e2e-2026-10-17/spec.md`

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `lib/engine/langgraph/prompts/l3sf-refine.md` step 4 states the marker placement rule (first body line under the heading, never on the heading line)
- [x] The `_(researched)_` legend entry carries the same placement rule and adjacent stale phrasing is pruned in the same lines
- [x] Live verify: refine T06 on a spec-less feature with research recommendations applies (`spec-awaiting-human`), spec headings match `SPEC_SECTION_HEADINGS` exactly
- [x] `tests/agent-frontmatter-audit.test.ts` still passes

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
