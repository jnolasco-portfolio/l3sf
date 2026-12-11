# 05: Refine role — relocate `buildToolLoopPrompt`, `REFINE_CORRECTIVE_PROMPT`, and the inline `kind: "refine"` reminder

**What to build:** Three embedded antipatterns in `lib/engine/langgraph/subgraphs/refine.ts`:

1. `buildToolLoopPrompt(specPath)` at lines 68–88 — constructs the phase-1 user prompt and interpolates the feature's spec path.
2. `REFINE_CORRECTIVE_PROMPT` at lines 93–97 — corrective string passed to `runTypedToolLoop`'s `correctivePrompt?` slot for phase-2 schema-failure retries.
3. The inline `instructions: state.prompt + "\n\nCRITICAL: Your final envelope MUST have kind: \"refine\". …"` reminder at line 172 — a belt-and-braces `kind` reminder appended to the system instructions at runtime.

Move all three into named sections of `lib/engine/langgraph/prompts/l3sf-refine.md`:

- A `## Phase-1 user prompt` section contains the user prompt body verbatim. The spec-path interpolation point is exposed as `{{SPEC_PATH}}` (a narrow, single-token placeholder; full-state content keeps the rest verbatim).
- A `## Corrective prompt (phase-2 parse failure)` section holds the corrective text verbatim.
- A new `**Never return a `kind` other than `"refine"`**` hard rule in the existing Hard-rules list replaces the inline reminder; the schema-bound `RoleEnvelopeSchema["refine"]` already rejects wrong kinds at phase-2 parse, so the reminder is now purely documentary.

Modify `subgraphs/refine.ts` `toolLoopNode`:

- Remove `buildToolLoopPrompt` and `REFINE_CORRECTIVE_PROMPT`.
- Read sections via `parseRolePromptSections(state.prompt)`.
- Substitute `{{SPEC_PATH}}` with the rendered `.scratch/<feature>/spec.md` path (the same `getFeatureFromPrompt` + fallback used today) and pass the result as `prompt`.
- Pass `sections.corrective` as `correctivePrompt` to `runTypedToolLoop`. When the `.md` lacks the corrective section (cassettes, fixtures), pass `undefined` so the helper's no-corrective path runs.
- Drop the inline `instructions: state.prompt + "…"` line; `sections.system` becomes the sole system content.

**Why now:** F1 from the antipattern review. Refine is the highest-traffic role (every `ready-to-spec` ticket) and the only role with three separate antipatterns; cleaning it here simplifies any future work on `l3sf run --feature=… --prompt`.

**Substitution scope:** The single placeholder `{{SPEC_PATH}}` is the only template substitution in `l3sf-refine.md`. Its renderer lives next to the subgraph (`renderUserPrompt(sections.user, specPath)`). The audit in `tests/agent-frontmatter-audit.test.ts` gets one new assertion: no role prompt contains an unrecognized `{{…}}` placeholder (catches drift between the renderer and the .md). The audit will pin the placeholder set; this ticket introduces `{{SPEC_PATH}}` and the audit allows it explicitly.

**Source:** conversation 2026-10-14 (prompt-source-of-truth plan, D1 O1-A, D2 narrow placeholder convention, D4 O4-2)
**Research:** context7=0, web_search=0, anchors=lib/engine/langgraph/subgraphs/refine.ts (three antipattern sites), lib/engine/langgraph/prompts/l3sf-refine.md (target file), lib/engine/langgraph/role-prompt-sections.ts (parser), lib/engine/langgraph/typed-tool-loop.ts (correctivePrompt slot)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0011, ADR-0018, ADR-0020 (spec path), ADR-0026 (two-phase typed tool loop)
**Blocked by:** 02 (parser), 03 (heading-level rename)

**Status:** done

- [x] `lib/engine/langgraph/prompts/l3sf-refine.md` carries a `## Phase-1 user prompt` section whose body matches the current `buildToolLoopPrompt(specPath)` content, with `{{SPEC_PATH}}` substituted for the runtime-interpolated spec-path fragment.
- [x] `lib/engine/langgraph/prompts/l3sf-refine.md` carries a `## Corrective prompt (phase-2 parse failure)` section whose body matches `REFINE_CORRECTIVE_PROMPT` verbatim.
- [x] `lib/engine/langgraph/prompts/l3sf-refine.md` carries a `**Never return a `kind` other than `"refine"`**` hard rule in the existing Hard-rules list (replaces the inline TS reminder).
- [x] `subgraphs/refine.ts` no longer declares `buildToolLoopPrompt` or `REFINE_CORRECTIVE_PROMPT`.
- [x] `subgraphs/refine.ts` `toolLoopNode` calls `parseRolePromptSections(state.prompt)`, threads `system` / `user` / `corrective` to `runTypedToolLoop`, substitutes `{{SPEC_PATH}}` in the user section, and no longer appends an inline CRITICAL reminder to instructions.
- [x] `tests/agent-frontmatter-audit.test.ts` — the ticket-02 audit assertion passes for `l3sf-refine.md`.
- [x] `tests/engine/langgraph/refine.test.ts` — same pass count as before.
- [x] New audit test: prompts that declare `## Phase-1 user prompt` MUST have no unrecognized `{{…}}` placeholder outside the allowed set (this ticket allows `{{SPEC_PATH}}`). The audit lists the allowlist; review/verify tickets grow it as needed.

## Audit

### Implement (2026-10-14)

Migrated three antipatterns from `lib/engine/langgraph/subgraphs/refine.ts` to named sections in `lib/engine/langgraph/prompts/l3sf-refine.md`:

- `buildToolLoopPrompt(specPath)` (lines 68–88) → `## Phase-1 user prompt` section with `{{SPEC_PATH}}` placeholder for the spec-path interpolation.
- `REFINE_CORRECTIVE_PROMPT` (lines 93–97) → `## Corrective prompt (phase-2 parse failure)` section.
- The inline `instructions: state.prompt + "…CRITICAL: Your final envelope MUST have kind: \"refine\"…"` reminder (line 172) → a `**Never return a kind other than "refine"**` hard rule in the existing Hard-rules list (the schema is the binding gate; the rule is documentary).

The subgraph now:
- Reads sections via `parseRolePromptSections(state.prompt)`.
- Substitutes `{{SPEC_PATH}}` in the user section via a small inline renderer.
- Threads `system` / `user` / `corrective` to `runTypedToolLoop`.
- Falls back to `sections.system` for `prompt` when the .md file lacks the user section (legacy cassettes, fixture tests).

Added a placeholder audit in `tests/agent-frontmatter-audit.test.ts`: every `{{…}}` token in a role prompt must be in an explicit allowlist (currently `{SPEC_PATH}` only). New placeholders require both an allowlist entry and a renderer in the role's subgraph.

Verified:
- `tests/engine/langgraph/refine.test.ts` — 9/9 green.
- `tests/agent-frontmatter-audit.test.ts` — 11/12 green; the ticket-02 audit now passes for triage/refine/research; review/verify still fail as expected (ticket 06).
- `tests/engine/langgraph/*.test.ts` (all 18) — clean.

No changes outside the listed files.

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `d9d5350` (refactor(langgraph): relocate refine toolLoop/corrective prompts to .md (ticket 05)). The acceptance criteria were verified against the current tree.
