# Bug 03: Refine prompt lacks the resolved-library embed shape — `**Resolved Libraries:**` never surfaces from researched specs

**Severity:** Medium

**Discovered in:** live C5 drift-probe setup (`l3sf dispatch 03 --feature=list-ux`, 2026-10-17, `/tmp/qa-todo-app`), after the bug-01 prompt fix

## Repro

1. Feature `list-ux` (external npm dep `chalk`), ticket 03 through live refine.
2. `l3sf-research` returns `external_dependencies` entries with
   `context7_id`, `version`, and `surface`
   ('`lib/engine/langgraph/prompts/l3sf-research.md`' Output contract).
3. Refine embeds them into `## External Dependencies` as a prose sentence
   ("`chalk` npm package, pinned to `^4` (CommonJS) … API surface used: `dim`,
   `bold`, `level`. _(researched)_") — structured fields dropped.
4. `extractResolvedLibrariesFromSpec` (`lib/ticket-file.ts`) never matches a
   line of the `- <name>@<version> (<context7_id>)` shape from the section, so
   the ticket preamble's `**Resolved Libraries:**` field never renders
   (`formatResolvedLibrariesValue` → null) and implement/review can never bind
   a pinned API surface off the spec.

Evidence: `/tmp/qa-todo-app/.scratch/list-ux/spec.md` `## External Dependencies`
(no `name@version` bullet despite research resolving the library).

## Root cause

`lib/engine/langgraph/prompts/l3sf-refine.md` step 4 says only "Embed
`external_dependencies` into `## External Dependencies`" — no render shape. The
one consumer-pinned shape (`RESOLVED_LIB_IN_SPEC_PATTERN =
/^[-*]?\s*(\S+?)@(\S+)\s*\(([^)]+)\)/`) is documented nowhere the model reads.

## Impact

- The ADR-0017 resolved-library pipeline (research → spec → ticket preamble →
  implement grounding) silently degrades to prose: `context7_id` and pinned
  `surface` never reach implement.
- The C5 review-drift probe precondition ("spec carries non-null
  `context7_id` bindings") is structurally unreachable without hand-edits —
  probe blocked below needs this fix.

## Suggested fix

Prompt-file edit (writing-for-agents gate): step 4's
`external_dependencies` clause states the render shape — one bullet per entry,
`- <name>@<version> (<context7_id>)` exactly as the resolved-library reader
parses; unresolved entries stay as prose the reader ignores. No code change.

## Related

Same prompt/parser contract family as bug 01. Unblocks the sweep's C5 probe.
