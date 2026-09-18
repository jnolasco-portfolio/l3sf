# 09: Resolve Q1–Q8 grilling questions

**What to build:** Find answers to the eight grilling round-1 questions (Q1–Q8) parked in the handoff (`/tmp/dsf-handoff-2026-09-17.md` §"Pending work"), record the decisions here, and update `CONTEXT.md` and the relevant ADRs to reflect them. Two questions (Q1 → ADR-0006, Q6 → ticket 10) already have downstream artifacts; the others are pure documentation.

**Blocked by:** None (can start immediately; this ticket accepts the risk that the answers are calls the user may reverse)

**Status:** done

- [x] **Q1** — Pre-state-machine intake. Resolved by ADR-0006 (intake is pre-state-machine; audit `note` events have empty `transition_id`/`from_state`/`to_state` by design; reconciled in `docs/spec.md` §"Audit Log Requirements")
- [x] **Q2** — Case B/D naming + Triage-role reorg. Decision: keep single-letter labels; the dev-skill five roles and the orchestrator's four-case intake decision are orthogonal surfaces; no glossary change
- [x] **Q3** — Mirror vocabulary. Decision: keep `Mirror` as the term; the `local`-as-its-own-mirror reading is intentional (already codified in `CONTEXT.md` per ticket 07)
- [x] **Q4** — `parsePRsFlag` return type. Decision: keep `boolean | null`; the three-state distinction (`true | false | null`) is meaningful and refactoring adds ceremony without changing behaviour
- [x] **Q5** — Drift tolerance. Decision: drift is permanent for Phase 1; ADR-0008 candidate held; Phase 2 will add reconciliation
- [x] **Q6** — Parser consolidation. Decision: consolidate `parseTrackerKind`, `parsePRsFlag`, and `hasValidTrackerTitle` into `lib/tracker-config.ts`; ticket 10 filed for the refactor
- [x] **Q7** — Remote-kind wiring timing. Decision: defer; the github/gitlab paths are tested in `lib/intake-fetch.ts` + `resolveMirrorPath` but no CLI driver exists; defer until a remote-kind workflow actually exercises the code
- [x] **Q8** — Seam settled-ness. Decision: settled; the eight intake seams ship with 19 tests in `tests/orchestrator-intake.test.ts`; no re-cutting needed
- [x] `CONTEXT.md` updated — "Open glossary items" appendix replaced with "Resolved Q1–Q8 decisions" section that cross-references this ticket
- [x] `docs/adr/0006-intake-happens-before-needs-triage.md` updated — `spec-draft.md` references replaced with `docs/spec.md`
- [x] `docs/spec.md` reconciled per ticket 06 row deltas (in place; supersedes the prior `spec-draft.md`)

## Q1 — Pre-state-machine intake

**Question.** Is intake a tracked transition or a pre-state-machine procedure?

**Decision.** Pre-state-machine.

**Reasoning.** A transition is a change in canonical state. At the moment intake runs, the ticket has no canonical state — `Status:` is either missing (Case D) or set to whatever the source had (Case B, e.g. `Status: claimed` from a wayfinder ticket). Intake's job is to set `Status: needs-triage` and append the first audit event. There is no `from_state` to record, no `transition_id` to mint, and no guard to validate against the state machine — three of the four things the 13-step decision procedure depends on.

The alternative ("intake is a transition into `needs-triage`") was considered in ADR-0006 and rejected because it would force `needs-triage` to mean both "I have the ticket and have not triaged it" and "I do not have the ticket yet", and would require every subsequent transition out of `needs-triage` to wait for an intake-completion guard the state machine is not designed to express.

**Downstream artifact.** ADR-0006 (`docs/adr/0006-intake-happens-before-needs-triage.md`). Status: `proposed`; flip to `accepted` once the user ratifies.

## Q2 — Case B/D naming + Triage-role reorg

**Question.** Are `case: "B"` and `case: "D"` the right labels? How do the dev-skill five roles interact with the canonical intake decision?

**Decision.** Keep `case: "B"` and `case: "D"` as the single-letter labels. The two surfaces are orthogonal.

**Reasoning.** Case B and Case D name two paths through `classifyIntake` (`lib/orchestrator-intake.ts:89–122`): B rewrites an existing first non-blank line to `Status: needs-triage` when `## Audit` is present and empty; D prepends `Status: needs-triage` and appends an empty `## Audit` heading when the heading is absent. Renaming to descriptive names (e.g. `audit_empty_restate` / `free_form_intake`) would lengthen the wire format without changing the classification logic.

The triage-role reorg question is a non-issue once the two surfaces are separated: the `triage` DSF-dev skill's five roles (`needs-triage`, `needs-info`, `ready-to-implement`, `awaiting-human-decision`, `wontfix`) live in `docs/agents/triage-labels.md` and describe a maintainer-facing labelling system; the `classifyIntake` four-case decision is the orchestrator's runtime classification. They never collide: the dev skill proposes one of the five roles; the orchestrator emits one of four cases plus three refusal reasons.

**Downstream artifact.** None. No code change. No glossary change.

## Q3 — Mirror vocabulary

**Question.** Should the `Local Markdown` case (where the canonical ticket file IS the mirror, no separation) still be called "mirror"?

**Decision.** Yes. The `local`-as-its-own-mirror reading is intentional.

**Reasoning.** A `Mirror`, in DSF, is "the canonical DSF surface for state and audit, located at a known path under `.scratch/<feature>/`". For non-`local` trackers, this surface is a separate file at `.scratch/<feature>/mirrors/<NN>-<slug>.md`. For `local`, the canonical ticket file at `.scratch/<feature>/issues/<NN>-<slug>.md` IS the mirror — there is no separation because the source tracker is the same directory. The distinction is in the file location, not in the concept.

Renaming the `local` case to something else (e.g. "origin" or "primary") would introduce a synonym for "canonical ticket file" that does not exist anywhere else in the codebase. The current vocabulary is leaner.

**Downstream artifact.** Codified in `CONTEXT.md` per ticket 07. No further change.

## Q4 — `parsePRsFlag` return type

**Question.** Should `parsePRsFlag` return `boolean | null` (current), `boolean` (treating missing as `false`), `Option<boolean>`, or a richer "missing | yes | no" enum?

**Decision.** Keep `boolean | null`.

**Reasoning.** The three-state distinction is meaningful. A tracker that does not declare PRs as a request surface (null) is different from one that explicitly says "no" (false). The current return type surfaces that distinction. The orchestrator prompt's intake step 1.4 already references the explicit "yes/no" form (`agents/dsf-orchestrator.md:34–37`); collapsing the missing case to false would silently change behaviour for trackers that omit the marker (which is currently the norm — only the `Local Markdown` tracker at `docs/agents/issue-tracker.md:1` carries an explicit `**PRs as a request surface: no.**` line).

The alternative (`Option<boolean>`) would require introducing a wrapper type for one parser; the cost is not justified by the use case. The richer enum ("missing | yes | no") would lock the wire format in three named values; `null` is leaner.

**Downstream artifact.** None. No code change.

## Q5 — Drift tolerance

**Question.** Is drift between a remote issue and its local mirror permanent, or is reconciliation ever required?

**Decision.** Permanent for Phase 1.

**Reasoning.** The orchestrator prompt at `agents/dsf-orchestrator.md:39` already states "Drift between issue and mirror is acceptable for Phase 1". A reconciliation step would require either a periodic re-pull (which adds a timer to a "dark" factory) or a pre-step-pull (which adds latency to every intake). Neither is justified for Phase 1's local-LLM-on-stable-environment use case.

Phase 2 will add reconciliation when external CI integration, persistent blocked-state storage, and FS-level append-only enforcement land together — those three changes together form the substrate that makes a periodic re-pull worth its latency cost.

**Downstream artifact.** None filed. ADR-0008 candidate held (rationale: the decision is already encoded in the orchestrator prompt; promoting it to an ADR pre-empts Phase 2's reconciliation design).

## Q6 — Parser consolidation

**Question.** Should `parseTrackerKind`, `parsePRsFlag`, and `hasValidTrackerTitle` move to a dedicated `lib/tracker-config.ts`?

**Decision.** Yes. Consolidate.

**Reasoning.** Three parsers across two files (`lib/orchestrator-intake.ts`, `lib/boot-check.ts`) plus a string check (`hasValidTrackerTitle`) all read the same source — `docs/agents/issue-tracker.md` — and produce small typed projections of its contents. The "one concept = one file" convention (`CONTEXT.md`, prior session's handoff) applies: tracker config is one concept; the parsers are three views of it.

The refactor is small enough to do in one PR (move + re-export + update imports). It does NOT add behaviour, does NOT change tests, does NOT require Q1 or any other unresolved decision.

**Downstream artifact.** Ticket 10 (refactor ticket). Filed.

## Q7 — Remote-kind wiring timing

**Question.** When should `runProductionIntake` wire `github` and `gitlab` kinds?

**Decision.** Defer.

**Reasoning.** The github/gitlab paths are tested in `lib/intake-fetch.ts:fetchBody` (commits `1607255` and `816eb21`) and `lib/orchestrator-intake.ts:resolveMirrorPath` (kebab-cased slug from title), but no CLI driver injects the `shellOut` and `questionTool` dependencies the runtime carrier needs. Wiring the CLI driver adds:
- A `bash: ask` permission surface for every intake (orchestrator prompt step 1.4 already plans for it; no new permission required).
- A `questionTool` integration for the `Other` kind (which is interactive by design).
- A shell-out sandbox story that does not exist for local execution.

None of these are blocking on a Phase 1 ticket. The handoff recommended deferring until a remote-kind workflow actually exercises the code; that recommendation stands.

**Downstream artifact.** None filed. If a future ticket needs remote-kind intake, it should reference this section and the existing tests in `lib/intake-fetch.ts`.

## Q8 — Seam settled-ness

**Question.** Do the eight intake seams in `lib/orchestrator-intake.ts` need re-cutting?

**Decision.** No. They are settled.

**Reasoning.** The eight seams (`parseTrackerKind`, `isWayfinderTicket`, `hasOrphanAuditEvents`, `classifyIntake`, `intakeAuditEvent`, `resolveMirrorPath`, `intake`, `parsePRsFlag`) ship with 19 tests in `tests/orchestrator-intake.test.ts` covering the four-case decision, wayfinder rejection, orphan-audit rejection, slug derivation, and composition with deps. Ticket `df6ca3d` tightened the wayfinder and audit-event detectors; ticket `1607255` closed the seams for non-local kinds. No failing tests, no missed boundary, no unresolved contract ambiguity.

Re-cutting now would invalidate the test suite without a behavioural change. Better to keep the seams settled until a real third caller appears.

**Downstream artifact.** None. No code change.

## What this ticket does NOT do

- Does NOT flip ADR-0006 to `accepted`. The user has not explicitly ratified it; the handoff parked that step.
- Does NOT file ADR-0008. Q5's "drift is permanent" decision is already encoded in the orchestrator prompt; promoting it to an ADR is parked.
- Does NOT write `lib/tracker-config.ts`. That is ticket 10.
- Does NOT touch `lib/intake-runtime.ts`. Q7 deferred remote-kind wiring.

## How to verify

1. `cat docs/spec.md | head -5` — confirm the new authoritative header.
2. `ls spec-draft.md 2>&1` — should report "No such file or directory".
3. `ls .scratch/conversational/spec-draft.md` — should report the file (historical archive).
4. `cat CONTEXT.md` — confirm "Resolved Q1–Q8 decisions" section replaces the old "Open glossary items" appendix.
5. `grep -n spec-draft.md docs/adr/*.md` — should return no hits in ADR bodies (only in `.scratch/` historical refs).
6. `npm test` and `npm run typecheck` — should be unchanged (no code modified).
