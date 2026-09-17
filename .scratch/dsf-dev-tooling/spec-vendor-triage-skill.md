Status: ready-to-implement

# Vendor triage dev skill aligned to DSF states

## Problem Statement

The DSF ships one triage capability in the runtime bundle (`skills/triage/SKILL.md`) that is already aligned to the Canonical State Machine and consumed by the Triage Sub-agent. But the maintainer-side triage capability a DSF maintainer invokes when developing the Factory comes only from the global matt-pocock skill installed at `~/.agents/skills/triage/`, which is uncustomizable per-repo and unversioned. That global skill speaks a five-role legacy vocabulary (`ready-for-agent`, `ready-for-human`) that bypasses the refinement gate if applied to a DSF Canonical ticket state, and it carries a grilling step plus two companion documents (`AGENT-BRIEF.md`, `OUT-OF-SCOPE.md`) built around a GitHub-issue workflow DSF does not use: DSF's equivalent artifacts are the durable, versioned refine spec (the agent brief) and the local-markdown tracker under `.scratch/`. The dev-tooling slice that vendored `setup-matt-pocock-skills` explicitly declared "reworking the other matt-pocock dev skills (`triage`, `to-tickets`, `wayfinder`, …)" out of scope, so triage remains the open contradiction: a maintainer running triage here could move a ticket to a state the state machine accepts but the Workflow does not intend, enriching no durable record of the decision.

## Solution

Vendor a DSF-customized `triage` DSF-dev skill into the project-scope skills directory (`.opencode/skills/triage/`), git-tracked and kept separate from the runtime bundle per the distribution decision (ADR-0001). The vendored skill is a modified fork of matt-pocock's triage skill, stripped to triage only: it speaks DSF Canonical ticket states so it proposes exactly T01 (`needs-info`), T02 (`ready-to-spec`), or T03 (`wontfix`); it splits grilling to the Refine flow — the durable, versioned spec produced after `ready-to-spec` is the DSF agent brief, so brief-writing is not re-added; and it adopts a durable out-of-scope knowledge base at `.scratch/out-of-scope/<concept>.md` for rejected enhancement requests. The maintainer-facing interactive operations (show bucket queues, quick state override, resume a previous session) are kept and adapted to the local-markdown tracker. The five-role mapping doc remains a compat record for other dev skills but is not this skill's vocabulary. A single consistency test pins the contract so `npm test` fails if legacy labels or a grilling step ever return. The runtime bundle `skills/triage/SKILL.md` is untouched.

## User Stories

1. As the DSF maintainer, I want the `triage` dev skill vendored into `.opencode/skills/triage/`, so that its content is customizable per-repo and its edits are version-controlled instead of living in my global skills directory.
2. As the DSF maintainer, I want the vendored copy to be the one opencode loads in this repo, so that running triage here uses the DSF-aligned version and never the unaligned global one.
3. As the DSF maintainer, I want a provenance note on the vendored skill stating it is a modified fork of matt-pocock's triage skill, so that future readers know its lineage and that it is not kept in sync with upstream.
4. As a DSF contributor reading a dev ticket, I want triage roles written as DSF Canonical ticket states, so that the vocabulary matches exactly what the state machine accepts.
5. As a DSF maintainer, I want the skill to propose only T01 (`needs-info`), T02 (`ready-to-spec`), and T03 (`wontfix`), so that a valid request enters the refinement gate rather than jumping past it to implementation.
6. As a DSF maintainer, I want the legacy labels `ready-for-agent` and `ready-for-human` never applied by this skill, so that no ticket can be moved to a state that bypasses the refinement gate.
7. As a DSF maintainer, I want classification to use the DSF work-type vocabulary (`feature`, `bug`, `refactor`, `chore`, `docs`, `test`) plus urgency and impact, so that the dev skill and the runtime Triage Sub-agent describe requests the same way.
8. As a DSF maintainer, I want the grilling and domain-modeling steps removed from triage, so that fleshing a request into shape is the Refine Sub-agent's responsibility inside the refinement gate, not triage's.
9. As a DSF maintainer, I want a request that needs fleshing out routed to `ready-to-spec`, so that the Refine Sub-agent produces the durable, versioned specification.
10. As a DSF maintainer, I want a request missing essential context routed to `needs-info` with a triage-notes template of specific, actionable questions, so that the reporter knows exactly what to provide.
11. As a DSF maintainer, I want the skill to state explicitly that the DSF agent brief is the durable, versioned refine spec, so that nobody re-adds upstream's brief-writing mechanism inside triage.
12. As a DSF maintainer, I want an out-of-scope knowledge base at `.scratch/out-of-scope/<concept>.md`, one file per rejected concept, so that rejected enhancements have institutional memory that survives issue closure.
13. As a DSF maintainer, I want only rejected *enhancements* written to the out-of-scope knowledge base, so that the dedup checks are not poisoned with false rejections.
14. As a DSF maintainer, I want a request that is *already implemented* to close as `wontfix` pointing at where the behavior lives, without any out-of-scope record, so that built features are never recorded as rejections.
15. As the Triage flow, I want the out-of-scope knowledge base read during gather-context, so that a new request resembling a prior rejection surfaces the previous decision and reasoning instead of re-litigating it.
16. As the DSF maintainer evaluating a surfaced prior rejection, I want the choices confirm / reconsider / disagree, so that the maintainer owns the decision and the skill never decides for them.
17. As a DSF maintainer, I want the "show what needs attention" operation adapted to the local-markdown tracker in three buckets (never-triaged, `needs-triage` in progress, `needs-info` with reporter activity since the last triage notes), oldest first, so that backlog review is one command.
18. As a DSF maintainer, I want a quick state override that, when the maintainer says "move <ticket> to <state>", changes the `Status:` line and appends an audit `note` event, so that even a human poke on canonical state is recorded and the append-only invariant holds.
19. As a DSF maintainer resuming an interrupted triage, I want prior triage notes read and only still-unanswered questions re-asked, so that resolved questions are not re-opened.
20. As a DSF maintainer, I want every comment posted to the tracker during triage to carry the AI-generated disclaimer, so that any AI-authored comment stays identifiable.
21. As the other matt-pocock dev skills, I want the five-role table in the triage-label mapping doc preserved as a compat record, so that their one-string-per-role contract keeps working.
22. As a future reader, I want the out-of-scope knowledge base location documented in the issue-tracker conventions, so that the KB is discoverable and its rules are not re-derived.
23. As the runtime bundle, I want `skills/triage/SKILL.md` left untouched by this work, so that upstream projects keep the Triage Sub-agent behavior unchanged.
24. As the DSF runtime Triage Sub-agent, I want the vendored dev skill's vocabulary to agree with `docs/agents/triage-labels.md`'s notes, so that no dev-facing document tells a maintainer a state that a triage proposal cannot emit.
25. As a DSF maintainer, I want the five-role → DSF-state mapping and the vendored skill to stay in agreement, so that running `npm test` is the guard against drift back to legacy vocabulary.
26. As a DSF maintainer, I want the vendored skill folder to keep the standard skill layout (the skill document plus the small agent metadata file), so that opencode and future vendored skills treat it uniformly.
27. As the DSF dev-tooling tracker, I want this work recorded as a ticket and a spec in `.scratch/dsf-dev-tooling/`, so that history stays consistent with the prior vendoring slice.
28. As a DSF maintainer, I want the global `~/.agents/skills/triage/` copy to lose resolution only as a documented fallback, never silently, so that the failure mode of the vendoring is inspectable.

## Implementation Decisions

- **Vendoring location:** the new skill lives in `.opencode/skills/triage/` — opencode project-scope, git-tracked. It is a DSF-dev skill (never copied to upstream projects) and stays separate from the DSF-runtime bundle at the repo-root `skills/` per ADR-0001.
- **Copied set:** exactly two files — the rewritten `SKILL.md` and the small agent metadata file (`agents/openai.yaml`) copied verbatim from the global skill. The upstream companion documents are **not** vendored: the durable, versioned refine spec is the DSF agent brief, and the out-of-scope knowledge-base policy is carried as a section inside the new `SKILL.md` instead of a separate document.
- **Role vocabulary:** the skill proposes DSF Canonical ticket states only — `ready-to-spec` (T02), `needs-info` (T01), `wontfix` (T03) — and classifies with the DSF work-type, urgency, and impact shape shared with `lib/triage-analysis.ts`. The legacy labels `ready-for-agent` / `ready-for-human` are never proposed. The five-role table in the triage-label mapping doc stays byte-for-byte as the compat record for other dev skills and is not this skill's vocabulary; its existing notes already state DSF triage emits `needs-info`, `ready-to-spec`, and `wontfix`.
- **Grilling split:** the skill never invokes the grilling or domain-modeling skills. Requests that need fleshing out route to `ready-to-spec` so the Refine flow produces the spec; requests missing essential context route to `needs-info` with a triage-notes template. A short section states this split and names the Refine flow as the owner of refinement.
- **Out-of-scope knowledge base:** `.scratch/out-of-scope/<concept>.md`, one file per **concept** (not per ticket), grouping every prior request. Written only for rejected *enhancements*; never for already-implemented requests (those close with a pointer to the code instead). Read during gather-context; a concept match is surfaced to the maintainer with a confirm / reconsider / disagree choice. The format is a relaxed design note: a concept heading, the decision, a substantive reason referencing project scope, technical constraints, or strategy, and a prior-requests list.
- **Interactive operations:** the skill keeps three maintainer-facing operations adapted to the local-markdown tracker — show-what-needs-attention (three buckets, oldest first), triage-a-specific-ticket (gather context → recommend → wait for maintainer direction → apply the outcome), and resume-a-previous-session. The quick state override changes the ticket's `Status:` line **and** appends an audit `note` event with the actor and override reason, preserving the append-only invariant. The AI-generated disclaimer prefix is required on any tracker comment.
- **Local-tracker adaptation:** ticks the definitions onto `.scratch/<feature>/issues/*.md`: state lives in the `Status:` line, conversation history and triage notes append under `## Comments`, and a "never-triaged" ticket is one whose state is `needs-triage` with no Triage Notes yet. Duplicate reporting must name the related ticket path; a duplicate `wontfix` without a named related ticket is refused.
- **"Verify the claim" depth:** degraded to read-only static verification — redundancy search by domain concept and prior-rejection review — matching the runtime Sub-agent's read-only posture. Reproduction of bugs or running tests is explicitly out of triage; deep verification is the Verify Sub-agent's job downstream.
- **Global-copy resolution:** the project copy is expected to shadow the global skill on opencode restart. If the global copy still wins, the fallback is renaming `~/.agents/skills/triage` (e.g. to a `.upstream` suffix) so resolution is unambiguous; the fallback is a documented, inspectable step rather than a silent assumption.
- **Provenance:** the vendored `SKILL.md` carries a provenance note — a modified fork of matt-pocock's triage skill, customised for DSF's Canonical ticket states and local-markdown tracker, one-way fork with no ongoing upstream sync.
- **Tracker bookkeeping:** the work is recorded as one ticket under `.scratch/dsf-dev-tooling/issues/` and one spec file beside the existing feature spec (the existing `spec.md` documents a different, already-implemented slice and is left untouched so history is not rewritten).

## Testing Decisions

- **Single seam:** one test file proves the vendored skill's external contract — the content of the vendored `SKILL.md` as a document contract — in the style of the existing vocabulary-contract tests (`tests/triage-labels.test.ts`, `tests/state-machine.test.ts`). One seam covers all of it: no deeper code exists to test.
- **What makes a good test here:** external behavior only, never prose or formatting details. The contract is: triage proposes only states the state machine accepts; legacy applied labels never appear; a grilling step is never referenced; and the out-of-scope knowledge base is present. Anything else about the document is not testable worth.
- **Assertions:** the set of states the skill proposes is a subset of `TICKET_STATES` from the canonical state list; `ready-for-agent` and `ready-for-human` do not appear as applied labels; the skill does not reference invoking the grilling or domain-modeling skills; and the `.scratch/out-of-scope/` knowledge base location appears in the skill.
- **Prior art:** `tests/triage-labels.test.ts` (parses a doc, asserts membership in the canonical state list, asserts a non-identity mapping) and `tests/state-machine.test.ts` (asserts on the canonical state vocabulary). The new test follows the same node:test + `tsx` shape run by `npm test`.
- **Verification:** `npm test` and `npm run typecheck` pass; a manual restart confirms the `triage` skill resolves to the project copy.

## Out of Scope

- Changing the DSF-runtime bundle's `skills/triage/SKILL.md` or the Triage Sub-agent behavior.
- Editing the triage-label mapping doc or its existing consistency test (a tested artifact of a completed slice).
- Vendoring or reworking the other matt-pocock dev skills (`to-tickets`, `wayfinder`, etc.).
- Adding `blocked` (T04) proposals or any Phase 2 state-machine work.
- Handling external pull requests as a request surface (the local-markdown tracker has no PR concept).
- Ongoing sync with upstream `mattpocock/skills` after vendoring (one-time fork; provenance note only).
- Migrating existing `.scratch/*` ticket files from legacy to canonical vocabulary.
- Running the full DSF state-machine workflow against dev-tooling tickets (the dev-tooling tracker stays a lightweight matt-style tracker).

## Further Notes

- This slice follows the dev-tooling slice that vendored `setup-matt-pocock-skills`; that spec explicitly carved out "reworking the other matt-pocock dev skills (`triage`, …)" as future work. This is that work for triage.
- The vendored skill is a DSF-dev skill by the CONTEXT.md taxonomy — it is never copied to upstream projects; the runtime bundle `skills/triage/SKILL.md` remains the only triage capability shipped upstream.
- The DSF agent brief is the durable, versioned refine spec produced by the Refine flow after `ready-to-spec` and approved at the refinement gate; triage does not write briefs.
- The out-of-scope knowledge base serves both prior rejection of the same request and dedup on lookalikes; it complements, and does not replace, the runtime duplicate-detection heuristic in `lib/triage-duplicate-detection.ts`.