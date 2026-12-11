# Bug 02: Refine cannot rewrite a drifted spec — apply_patch-only write surface deadlocks recoveries into T07

**Severity:** Medium-High

**Discovered in:** live C5 drift-probe setup (`l3sf dispatch 03 --feature=list-ux`, 2026-10-17, `/tmp/qa-todo-app`), after the bug-01 prompt fix landed

## Repro

1. Ticket `03-fr-1-*` at `ready-to-spec`, spec-less feature.
2. First refine dispatch writes spec.md (apply_patch can create a new file when the model emits a file-mode diff), then a
   sequence of follow-up apply_patch calls must append/edit sections.
3. Any dispatch whose model emits one malformed patch mid-run leaves the file
   partially written, frontmatter bumped (the model bumped versions it cannot
   now confirm), and sections missing (`SPEC_METADATA_MISMATCH` on the next
   dispatch — audited).
4. The retry refine dispatch re-reads the drifted file, bumps/preserves
   frontmatter, and then repeatedly fails with `git apply` errors
   (`corrupt patch` / `patch does not apply`) because its only write surface
   (`apply_patch`) requires a valid unified diff against the current content —
   a full rewrite the 35B-role model cannot emit reliably.
5. Refine honestly escalates T07 (`needs-info`) rather than fabricating —
   correct behavior, but the ticket is stuck: a `needs-info` reset (T05) only
   relays BACK into the same apply_patch-only corridor, so a defensible
   recovery is structurally unreachable.

Observed audit trail in `.scratch/todo-app` feature `list-ux`, ticket 03
(`evt-dispatch-0002` SPEC_METADATA_MISMATCH; later T07 reason: "every
subsequent apply_patch against this file fails with git apply errors
('corrupt patch' / 'patch does not apply')").

## Root cause

The refine role's tool surface (`skills/l3sf-refine/schemas.ts` `RoleTooling.tools`:
`read_file`, `search_files`, `search_content`, `apply_patch`, `skill_run`,
`write_todo`) lacks `write_file`, while the prompt already references a `write`
call ("Your terminal action is exactly one `write` call to `{{SPEC_PATH}}`").
`lib/engine/seams/tools.ts` documents that `git apply` cannot create files /
rewrite drifted content reliably — `write_file` exists for exactly this class.

## Impact

- Any spec that drifts mid-refine (malformed patch, interrupted run) strands
  the ticket in an unreachable recovery corridor.
- Refine inflation risk: the model bumps `spec_version` while its write fails,
  inflating versions into orphan state.

## Suggested fix

1. Add `write_file` to `RoleTooling.tools` in `skills/l3sf-refine/schemas.ts`
   (spec path only).
2. Fold the same truth into the prompt: the "single write surface" sentence and
   the terminal-action hard rule state `apply_patch` *and* `write_file` writing
   only `.scratch/<feature>/spec.md` — one write surface policy, stated once
   where each instruction lives.
3. Update any tool-list pin that asserts the refine surface (including
   `tests/agent-frontmatter-audit.test.ts` or whoever pins `RoleTooling.tools`).

## Related

Family with 2026-10-16-full-rerun bug 05 (tool-loop accounting) and bug 04
(apply_patch newline): both are refine write-surface robustness gaps.
