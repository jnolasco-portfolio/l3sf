# 07: Orchestrator-decide `correctivePrompt` — relocate body_quote retry prose skeleton to `.md`

**What to build:** Move the embedded corrective-prompt prose at `lib/orchestrator-decide.ts:723-736` (the body_quote retry that re-dispatches Triage once with the ticket body inlined) to a new file `lib/engine/langgraph/prompts/corrective-triage-body-quote.md`. The runtime body-substitution logic stays in TS (the body content is inlined by the orchestrator at the corrective-retry boundary per ADR-0026 O3c) — only the static prose skeleton moves. Three placeholders: `{{TICKET_PATH}}`, `{{BODY_INLINE}}`, `{{PREVIOUS_QUOTE_LENGTH}}`. The renderer reads the file once via `readFileSync(join(L3SF_HOME, "lib/engine/langgraph/prompts/corrective-triage-body-quote.md"))` (the existing `l3sf-config.ts` `L3SF_HOME` resolution path — see `lib/engine/dispatch.ts:209-218` for the canonical `findPackageRoot` walk) and substitutes via simple string replacement. Cache the read at module load to avoid repeated IO on every triage retry.

Extend the placeholder audit's allowlist (`tests/agent-frontmatter-audit.test.ts`) to include `{{TICKET_PATH}}` / `{{BODY_INLINE}}` / `{{PREVIOUS_QUOTE_LENGTH}}`. The audit also gets a new assertion: any `.md` file under `lib/engine/langgraph/prompts/corrective-*.md` must declare the same placeholders its renderer substitutes — drift between the .md and the renderer surfaces as a missing-allowlist entry.

**Why now:** F1 from the antipattern review (D5-O5-1). This is the last of the eight antipattern sites listed in the F1 review.

**Source:** conversation 2026-10-14 (prompt-source-of-truth plan, D5 O5-1)
**Research:** context7=0, web_search=0, anchors=lib/orchestrator-decide.ts:723-736 (antipattern site), lib/engine/dispatch.ts:209-243 (canonical role-prompt read path), lib/engine/langgraph/prompts/ (target directory)
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0026 (O3c corrective-retry mechanism)
**Blocked by:** 02 (parser), 05 (placeholder audit allowlist)

**Status:** done

- [x] `lib/engine/langgraph/prompts/corrective-triage-body-quote.md` exists with the static prose skeleton. Body length `{{PREVIOUS_QUOTE_LENGTH}}` and `{{TICKET_PATH}}` and `{{BODY_INLINE}}` placeholders are substituted at runtime by orchestrator-decide.
- [x] `lib/orchestrator-decide.ts:723-736` no longer inlines the prose skeleton as a TS string constant. The build path reads the .md file (cached) and substitutes.
- [x] `tests/agent-frontmatter-audit.test.ts` — placeholder allowlist extends with `{{TICKET_PATH}}` / `{{BODY_INLINE}}` / `{{PREVIOUS_QUOTE_LENGTH}}`; a new audit assertion confirms `lib/engine/langgraph/prompts/corrective-triage-body-quote.md` declares no unrecognized placeholders.
- [x] `tests/orchestrator-decide.test.ts` — same pass count as before.
- [x] Module-load IO is acceptable for a one-time read; cached thereafter to avoid repeated disk access during dispatch.

## Audit

### Implement (2026-10-14)

Moved the 14-line embedded corrective-prompt prose in `lib/orchestrator-decide.ts:723-736` to `lib/engine/langgraph/prompts/corrective-triage-body-quote.md` with three placeholders (`{{TICKET_PATH}}`, `{{BODY_INLINE}}`, `{{PREVIOUS_QUOTE_LENGTH}}`).

`orchestrator-decide.ts` now:
- Reads the .md file once at module load via `loadCorrectiveBodyQuotePrompt()` (walks up from the file's directory looking for the package root that ships `prompts/`).
- Substitutes via `replaceAll(...)` at the corrective-retry boundary (the body-inlining logic stays in TS per ADR-0026 O3c).
- Throws a hard error if the .md is missing — deployment-time drift, not a code-shape problem.

Extended the placeholder allowlist in `tests/agent-frontmatter-audit.test.ts` with the three new placeholders, and added a new audit assertion covering `lib/engine/langgraph/prompts/corrective-*.md` files (any future corrective prompt file must declare only allowlisted placeholders).

Verified:
- `tests/orchestrator-decide.test.ts` — 77/77 green.
- `tests/agent-frontmatter-audit.test.ts` — 13/13 green (was 12/12 before this ticket; +1 corrective-prompt assertion).
- All `tests/engine/langgraph/*.test.ts` (18 files) — clean.
- `tests/engine/dispatch.test.ts tests/engine/verbs/dispatch-gh-path.test.ts tests/orchestrator-intake.test.ts tests/skills/eval-model/roles.test.ts` — clean.

This is the last of the eight antipattern sites from the F1 review. All migrations from F1 are now closed.

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `d777dc4` (refactor(orchestrator): relocate body_quote corrective prompt to .md (ticket 07)). The acceptance criteria were verified against the current tree.
