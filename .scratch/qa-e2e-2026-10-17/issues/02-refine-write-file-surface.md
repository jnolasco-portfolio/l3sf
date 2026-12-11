# 02: Give refine a `write_file` surface for spec rewrites

**What to build:** Refine's only write surface is `apply_patch` (a valid unified diff against current content). When a spec drifts mid-run (malformed patch, version bump without all 18 sections), the retry refine cannot recover: repeated `git apply` failures leave the ticket honest but stuck in `needs-info`, and a `needs-info` reset re-enters the same dead corridor. Add `write_file` to the refine role's tool surface and state the write surface policy once at each instruction site (`read_file`/`write_file` write only `.scratch/<feature>/spec.md`), so a drifted spec can be rewritten wholesale on the next dispatch.

**Spec:** `.scratch/qa-e2e-2026-10-17/spec.md` (#01-family)

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `RoleTooling.tools` in `skills/l3sf-refine/schemas.ts` includes `write_file`
- [x] `lib/engine/langgraph/prompts/l3sf-refine.md` "Tool allowlist" line and the write-surface hard rule state `apply_patch` and `write_file` both writing only the spec path
- [x] Tool-surface pins updated so the full test suite passes (`npm test`)
- [x] Live verify: a drifted spec at `ready-to-spec` refines to `spec-awaiting-human` (T06) on a retry dispatch within one sweep run

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
