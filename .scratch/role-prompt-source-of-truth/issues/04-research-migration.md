# 04: Research role — relocate `TOOL_LOOP_PROMPT` to `## Phase-1 user prompt` section

**What to build:** Move the embedded `TOOL_LOOP_PROMPT` constant out of `lib/engine/langgraph/subgraphs/research.ts` (lines 33–44) and into a `## Phase-1 user prompt` section at the end of `lib/engine/langgraph/prompts/l3sf-research.md`. Modify `subgraphs/research.ts` to parse `state.prompt` with `parseRolePromptSections` and thread `system` / `user` through to `runTypedToolLoop`. Drop the constant. Apply the same fallback rule as ticket 03: when the .md file lacks a `## Phase-1 user prompt` section (legacy fixtures), the subgraph falls back to `sections.system` for `prompt`. The ticket-02 audit assertion in `tests/agent-frontmatter-audit.test.ts` flips to green for `l3sf-research.md`.

**Why now:** F1 from the antipattern review. Research is the second-smallest subgraph migration; the pattern is identical to ticket 03's triage migration.

**Source:** conversation 2026-10-14 (prompt-source-of-truth plan)
**Research:** context7=0, web_search=0, anchors=lib/engine/langgraph/subgraphs/research.ts, lib/engine/langgraph/prompts/l3sf-research.md, lib/engine/langgraph/role-prompt-sections.ts
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0011, ADR-0017 (research subgraph), ADR-0026
**Blocked by:** 02 (parser), 03 (heading-level rename already done)

**Status:** done

- [x] `lib/engine/langgraph/prompts/l3sf-research.md` carries a `## Phase-1 user prompt` section whose body matches the current `TOOL_LOOP_PROMPT` content verbatim.
- [x] `lib/engine/langgraph/subgraphs/research.ts` no longer declares `TOOL_LOOP_PROMPT`.
- [x] `subgraphs/research.ts` `toolLoopNode` calls `parseRolePromptSections(state.prompt)`, passes `system` as `instructions` and `user ?? system` as `prompt`.
- [x] `tests/agent-frontmatter-audit.test.ts` — the ticket-02 audit assertion passes for `l3sf-research.md`.
- [x] `tests/engine/langgraph/research.test.ts` — same pass count as before.
- [x] No change to `lib/engine/verbs/dispatch.ts` (the H3 rename is already in place from ticket 03).

## Audit

### Implement (2026-10-14)

Same migration shape as ticket 03 (triage). Removed `TOOL_LOOP_PROMPT` constant from `lib/engine/langgraph/subgraphs/research.ts:33-44`. Added the matching `## Phase-1 user prompt` section to `lib/engine/langgraph/prompts/l3sf-research.md`. `toolLoopNode` now parses `state.prompt` and threads system/user to `runTypedToolLoop` with the same fallback rule.

Verified:
- `tests/engine/langgraph/research.test.ts` — 3/3 green.
- `tests/agent-frontmatter-audit.test.ts` — 10/11 green; the ticket-02 audit assertion now passes for both `l3sf-triage.md` and `l3sf-research.md`. Refine/review/verify still fail as expected.

No changes outside the listed files.

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `aa36e06` (refactor(langgraph): relocate research TOOL_LOOP_PROMPT to .md section (ticket 04)). The acceptance criteria were verified against the current tree.
