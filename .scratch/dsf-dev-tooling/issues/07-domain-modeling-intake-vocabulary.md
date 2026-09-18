# 07: Domain-modeling pass — intake vocabulary into CONTEXT.md

**What to build:** Add the four vocabulary terms the intake-redesign commits (`60497b9..4cac4fd`) introduced — `Mirror` (Core entities), `Intake` (Workflow concepts), `Intake refusal` (Workflow concepts), and an extended `Canonical ticket state` row — to `CONTEXT.md`. Park the unresolved Q1–Q8 terms under an "Open glossary items" appendix so future contributors can find them without them leaking into the ubiquitous language.

**Blocked by:** None (can start immediately; this ticket accepts the risk that Q1–Q8 are unanswered)

**Status:** done

- [x] `CONTEXT.md` — `Mirror` term added under **Core entities** (defines it for non-`local` trackers; for `Local Markdown` the canonical ticket file IS the mirror — resolves Q3 partially)
- [x] `CONTEXT.md` — `Intake` term added under **Workflow concepts** (defines the pre-state-machine procedure, names the audit `note` event with empty transition fields, names `classifyIntake` as the decision function, points at the two implementing files)
- [x] `CONTEXT.md` — `Intake refusal` term added under **Workflow concepts** (lists the three refusal reasons and what they mean: `intake.audit_heading_missing`, `intake.already_in_flight`, `intake.not_a_dsf_ticket`; clarifies that intake refusals are recorded as `rejection` audit events with no transition)
- [x] `CONTEXT.md` — `Canonical ticket state` row extended (now mentions that intake sets the state to `needs-triage` and that updates flow through the 13-step decision procedure as T01–T29)
- [x] `CONTEXT.md` — new **"Open glossary items (awaits Q1–Q8)"** section added between the v0 acceptance criterion and the end of the file; lists each of Q1–Q8 with a one-line description and which ADRs they unblock
- [x] No edits to `lib/*.ts`, `agents/*.md`, or `docs/adr/*.md`
- [x] No edits to the orchestrator prompt's prose — the new `Intake` glossary entry is sufficient as a cross-reference; the prompt's step 1 already names the implementing files
- [x] No edits to the spec-draft delta report (ticket 06) — independent of this change
- [x] **Superseded (2026-09-17).** `spec-draft.md` is now `docs/spec.md`. The "treated as a draft" stance from the original ticket scope is obsolete; the spec is the authoritative reference and ticket 06's delta report is reconciled (see `06-spec-draft-delta-review.md` §"Reconciliation status"). The glossary additions in this ticket remain valid; no further changes needed.
- [x] No code changes; no tests added (this is a documentation pass, not a behaviour change)

## Why these four terms and not more

The handoff surfaced five candidate vocabulary updates: `Workflow` overload, `Triage role` reorg, `intake` vocabulary, `mirror` per Q3, and the `Workflow→Ticket→envelope→transition` family. Of those, only three resolve without the Q1–Q8 grilling answers:

- `intake` vocabulary → resolves cleanly; new `Intake` and `Intake refusal` entries
- `mirror` per Q3 → partially resolves (the `Local Markdown` no-separation case is named in the `Mirror` entry); the remaining semantic question (whether the `local` case should still be called "mirror") is parked under Q3 in the appendix
- `Canonical ticket state` → resolved by adding the intake-sets-state clause

`Workflow` overload and `Triage role` reorg require Q1 and Q2 respectively. Both are parked under the appendix; neither will be added to the glossary until the grilling round-1 answers land.

The `Workflow→Ticket→envelope→transition` family depends on Q1 (whether dispatch sequences are `Workflow`s) and Q8 (whether the seams are settled). Held in the appendix.

## What this ticket explicitly does NOT do

- Does NOT draft ADRs. ADR-0006 (intake happens before `needs-triage`) is filed separately as ticket 08.
- Does NOT resolve any Q1–Q8 question. The appendix lists them; that's the entire scope of this pass for those terms.
- Does NOT touch `agents/dsf-orchestrator.md`. The orchestrator prompt already names `lib/orchestrator-intake.ts` and `lib/intake-runtime.ts` at step 1; adding a glossary cross-reference is sufficient.
- Does NOT touch `docs/spec.md`. The spec was reconciled in the same session; the glossary additions in this ticket are independent of the spec reconciliation.
- Does NOT move `Intake`, `Mirror`, or `Intake refusal` into a separate `CONTEXT-INTAKE.md` or sub-document. The repo is single-context per `docs/agents/domain.md:13–24`; everything stays in the root `CONTEXT.md`.

## How to verify

1. `cat CONTEXT.md` — confirm the four new entries and the appendix are present.
2. `grep -E "^(##|\\*\\*)" CONTEXT.md` — confirm section ordering: `## Core entities`, `## Workflow concepts`, `## Project quality`, `## Skill taxonomy`, `## v0 acceptance criterion`, `## Open glossary items (awaits Q1–Q8)`.
3. `grep -nE "\\*\\*(Intake|Mirror|Intake refusal|Canonical ticket state)\\*\\*:" CONTEXT.md` — confirm all four glossary entries are present and use the bold-term format.
4. `npm test` and `npm run typecheck` — should be unchanged (no code modified).

## Follow-ups parked

- F1 — Resume Q1–Q8 grilling to resolve the eight appendix items. The first three (`Intake`, `Mirror`, `Intake refusal`) will then either move out of the appendix into the body of `CONTEXT.md` or stay there with explicit deferral notes.
- F2 — ADR-0006 candidate is filed in ticket 08.
- F3 — `lib/tracker-config.ts` (Q6) and drift-is-permanent (Q5) ADRs held in ticket 09.
