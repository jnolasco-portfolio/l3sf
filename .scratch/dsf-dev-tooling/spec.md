Status: ready-to-implement

# Vendor setup-matt-pocock-skills + Align Triage Labels to DSF States

## Problem Statement

The DSF's dev tooling maps triage roles through `docs/agents/triage-labels.md`, but that file still ships matt-pocock's default vocabulary (`ready-for-agent`, `ready-for-human`), which does not exist anywhere in DSF. The `setup-matt-pocock-skills` skill that scaffolds that file lives only in the user's global skills directory (`~/.agents/skills/`), so its templates cannot be customized per-repo and its edits are not version-controlled. The DSF runtime `triage` skill already tells its Sub-agent to use DSF role names and "not matt-pocock's triage labels", while the mapping doc it defers to still prints the matt-pocock identity vocabulary — a direct contradiction. Result: reading a dev ticket either shows legacy state names no transition accepts, or hands the runtime skill two vocabularies that disagree.

## Solution

Bring `setup-matt-pocock-skills` into this repo as a vendored, customized DSF-dev skill at `.opencode/skills/setup-matt-pocock-skills/` (opencode project-skill scope, git-tracked, kept separate from the runtime bundle), and rework its `triage-labels.md` template alongside the consumed `docs/agents/triage-labels.md` so the five matt-pocock triage roles map onto DSF canonical ticket states. The mapping keeps the one-string-per-role contract the matt-pocock `triage` dev skill expects, and adds a reference block listing the full 13-state canonical vocabulary so no state is lost.

## User Stories

1. As the DSF maintainer, I want `setup-matt-pocock-skills` vendored into `.opencode/skills/`, so that I can customize it and track the customizations in git instead of editing my global skills directory.
2. As a DSF maintainer, I want the vendored copy to be the one opencode loads, so that running `/setup-matt-pocock-skills` uses the customized version.
3. As a DSF contributor reading any dev ticket, I want triage roles written as DSF canonical states, so that the vocabulary matches what the state machine accepts.
4. As the matt-pocock `triage` dev skill, I want a mapping of exactly five roles to five strings, so that I keep applying exactly one state role per issue unchanged.
5. As the DSF Orchestrator, I want every mapping value to be a member of `TICKET_STATES`, so that no proposed state outside the canonical set can be invented.
6. As the DSF runtime Triage Sub-agent, I want `skills/triage/SKILL.md` and `docs/agents/triage-labels.md` to agree, so that I am not told "use DSF roles" and handed matt-pocock labels at the same time.
7. As a DSF maintainer, I want `ready-for-agent` to map to `ready-to-implement`, so that the legacy "ready for AFK work" concept points at the DSF state where implementation actually begins.
8. As a DSF maintainer, I want `ready-for-human` to map to `awaiting-human-decision`, so that the legacy "needs human action" concept points at the DSF state where human action is required.
9. As a future reader of `triage-labels.md`, I want the full 13-state canonical vocabulary listed in one place, so that I can see every state without opening `spec-draft.md`.
10. As a future reader, I want the reference block clearly marked as "not role translations", so that I do not mistake it for label strings the `triage` skill applies.
11. As a DSF maintainer, I want the vendored template and the consumed `docs/agents/triage-labels.md` to carry identical content, so that re-running setup produces the same vocabulary.
12. As a DSF maintainer, I want a `Triage role` glossary entry in `CONTEXT.md`, so that the role→state bridge is part of the domain language.
13. As a reader of `AGENTS.md`, I want the Agent-skills summary line to name DSF states, so that it does not advertise legacy role names.
14. As a DSF maintainer, I want the setup skill's Section B to stop claiming "each label string equal to its name", so that running `setup` in this repo does not rewrite the mapping back to the identity vocabulary.
15. As a DSF maintainer, I want the vendored skill to carry a provenance note, so that future readers know it is a modified fork of matt-pocock's skill.
16. As a DSF maintainer, I want a single automated consistency check that the mapping values are valid canonical states, so that drift back to legacy vocabulary is caught by `npm test`.

## Implementation Decisions

- **Vendoring location:** `.opencode/skills/setup-matt-pocock-skills/` — opencode's project skill scope, git-tracked. Kept separate from the DSF-runtime bundle at repo-root `skills/`, which is copied to upstream projects per ADR-0001 and must not carry dev tooling.
- **Copied set:** the seven source files from `~/.agents/skills/setup-matt-pocock-skills/` (`SKILL.md`, `issue-tracker-github.md`, `issue-tracker-gitlab.md`, `issue-tracker-local.md`, `domain.md`, `triage-labels.md`, `agents/openai.yaml`), unchanged except `triage-labels.md` and the Section B wording in `SKILL.md`.
- **Single canonical mapping content:** the role→state table is written once and used verbatim for both the vendored template and `docs/agents/triage-labels.md`, so the seed and the consumed doc cannot drift apart.
- **The mapping** (five roles → five DSF states; values sourced from `spec-draft.md` § Canonical State Machine and enforced by `lib/state-machine.ts` `TICKET_STATES`):
  - `needs-triage` → `needs-triage` (spec #1)
  - `needs-info` → `needs-info` (spec #2)
  - `ready-for-agent` → `ready-to-implement` (spec #5)
  - `ready-for-human` → `awaiting-human-decision` (spec #9)
  - `wontfix` → `wontfix` (spec #13)
- **13-state reference block:** appended to `triage-labels.md`, explicitly labeled "Full canonical vocabulary (reference, not role translations)", listing `needs-triage`, `needs-info`, `ready-to-spec`, `spec-awaiting-human`, `ready-to-implement`, `ready-for-ci`, `ready-for-review`, `ready-for-verify`, `awaiting-human-decision`, `ready-to-merge`, `done`, `blocked`, `wontfix` — plus notes: DSF triage emits `needs-info`/`ready-to-spec`/`wontfix`/`blocked` (spec § Triage Agent); `spec-awaiting-human` is the refinement-gate subset of `ready-for-human`; `blocked` has no role counterpart. This keeps the doc a valid role→string contract for the `triage` dev skill while still naming every state.
- **`SKILL.md` Section B reworded** to "Do you want to keep the triage label vocabulary shipped in the `triage-labels.md` template? (recommended: **yes**)"; the claims that the defaults are equal to their names is removed.
- **`AGENTS.md` summary line:** refreshed to the mapped vocabulary (`needs-triage`, `needs-info`, `ready-to-implement`, `awaiting-human-decision`, `wontfix`).
- **`CONTEXT.md`:** add a `Triage role` glossary entry — a five-role bridge from the DSF-dev skill set onto Canonical ticket states; never itself a state; the mapping lives in `docs/agents/triage-labels.md`.
- **Global-copy resolution:** after vendoring, `/setup-matt-pocock-skills` must resolve to the project copy; if the global `~/.agents/skills/setup-matt-pocock-skills` still wins, fall back to renaming it or running opencode with `OPENCODE_DISABLE_EXTERNAL_SKILLS=1`.
- **No state-machine change:** this plan adds zero states; `ready-to-implement` and `awaiting-human-decision` already exist in `lib/state-machine.ts`.

## Testing Decisions

- **One seam only:** a single test file `tests/triage-labels.test.ts` (node:test via `tsx`, run by `npm test`) that parses the first mapping table out of `docs/agents/triage-labels.md` and asserts:
  - the left column is exactly the five matt-pocock roles, in order;
  - every right-column value is a member of `TICKET_STATES` imported from `lib/state-machine.ts`;
  - `ready-for-agent` maps to `ready-to-implement` and `ready-for-human` maps to `awaiting-human-decision` (i.e. the mapping is not the identity);
  - the vendored template table equals the consumed `docs/agents/triage-labels.md` table (single-source invariant).
- **What makes a good test here:** external behavior only — the doc's contract (valid states, exact role set, non-identity mapping) — never prose or formatting details. Consistent with existing tests that assert on the state vocabulary (`tests/state-machine.test.ts`, `tests/triage-transitions.test.ts`).
- **Manual verification:** restart opencode and confirm `/setup-matt-pocock-skills` resolves to the project copy; `npm run typecheck` unaffected (docs-only change otherwise).

## Out of Scope

- Reworking the other matt-pocock dev skills (`triage`, `to-tickets`, `wayfinder`, etc.) into DSF-runtime skills.
- Adding the remaining DSF-runtime skills `implement`, `review`, `verify`, `merge` (separate DSF-v0 work).
- Changing the DSF canonical state machine or the Phase 1 transition set.
- Ongoing sync with upstream `mattpocock/skills` after vendoring (one-time fork; provenance note only).
- Migrating existing `.scratch/dsf-v0` ticket files from legacy to mapped vocabulary.
- Phase 2 `blocked`-state transitions.

## Further Notes

- Resolves a contradiction surfaced during design: `skills/triage/SKILL.md` told the runtime Sub-agent to use DSF role names while `docs/agents/triage-labels.md` still shipped the legacy identity vocabulary. The two now agree by construction.
- The mapping values are canonical states defined in `spec-draft.md` § Canonical State Machine (references #1, #2, #5, #9, #13 above).
- `docs/agents/issue-tracker.md` already points to `docs/agents/triage-labels.md` for role strings; no issue-tracker change needed.