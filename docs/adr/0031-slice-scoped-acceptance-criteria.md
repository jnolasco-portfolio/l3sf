---
status: accepted
---

# A slice's acceptance criteria are the spec's criteria grouped by the requirement they serve

`spec.md ## Testable Acceptance Criteria` gains one subsection per slice, headed by the requirement id the criteria serve (`### FR-1`). A ticket's `- [ ]` checklist becomes a render of **its own group** rather than of the whole spec's list. The verify role verifies the ticket's criteria instead of the spec's, and the engine refuses a verification that names a criterion the ticket does not own. A spec with no groups keeps today's behaviour: every ticket carries the full list.

## Context

The L3SF engine has exactly one acceptance-criteria list — `spec.md ## Testable Acceptance Criteria` — and every ticket receives a byte-identical projection of it. No layer scopes criteria per ticket.

The measured consequence, from the 2026-10-27 QA sweep against `todo-app` (14 tickets cut from a 13-criterion spec):

- All 14 tickets carried all 13 criteria. The count was identical in every file.
- Ticket `todo-app/04` implements the CLI `add` command. Its verification reported `AC-1, AC-7, and the CLI facet of AC-13 pass` and the other ten criteria `not_run`, and routed to **T23 (blocked)** rather than **T20 (passed)**:

  > `unverified criteria: AC-2 (No 'list' command exists; out of scope for this ticket (belongs to #05).); AC-3 (Out of scope (#05).); AC-4 (No 'done' command; out of scope (#06).); …`

  The verify role recovered the correct per-ticket mapping from prose, one criterion at a time, and recorded it in an audit string. Nothing downstream could join against it.
- T20 — "verification passes" — was unreachable for any ticket that did not implement the whole feature.
- The T06 checklist-render note was identical for every ticket (`active=13, dropped=0`), so the render carried no per-ticket information at all.

The ticket's stated contract and its actual scope therefore disagree. The implement role was told "**Testable Acceptance Criteria** are your contract", given thirteen criteria, built one or two of them, and said so in its audit note; the review role approved it on the same basis. Each role inferred the intended subset from prose. That is the defect: the ticket cannot state its own criteria.

Three structural blockers, all confirmed in the current code:

1. **The data model has nowhere to put the scope.** `ParsedAcceptanceCriterion` (`lib/ticket-file.ts:1090-1105`) carries four fields — `text`, `cleanText`, `marker`, `dropped`. None names a requirement. `CandidateItem` (`lib/spec-workflow/to-tickets.ts:59-64`) carries the requirement identity; the two are never joined.
2. **The render has no scope parameter.** `renderAcceptanceChecklist` (`lib/ticket-file.ts:1346-1382`) takes `{ specActive, specDropped, existingBody, mode }`. `mode` is `"replace" | "append"` — a merge strategy, not a selection. `replace` writes the spec's full active list by construction (`lib/ticket-file.ts:1359-1362`).
3. **The verify role's contract is the spec's full list, and nothing cross-checks it.** `lib/engine/langgraph/prompts/l3sf-verify.md:24` instructs the role to "list every **Testable Acceptance Criterion**"; the hard rules at `:43-44` require "every spec acceptance criterion" to get an entry, and the role's criteria are "the ones in the spec's `## Testable Acceptance Criteria` section — every one of them, and nothing else". The ticket's body checklist does not feed the role's scope. The engine never compares `criterion_id` against the ticket's checklist or against the spec (`lib/orchestrator-decide.ts:1573-1582`; `criterion_id` is a free-form string in `lib/verify-analysis.ts:87-97`).

This is a known gap, recorded in the repo before this ADR:

> "The engine does not check the SPEC's own coverage. … A T06 guard that reads the spec's two sections and requires every FR to be covered would catch it at the gate, but **the two sections have no machine-readable link between them — an AC does not name the FR it covers** — so it cannot be checked without a format change."
> — `.scratch/corridor-2026-10-22/issues/09-a-slice-with-no-acceptance-criterion-is-not-a-slice.md:32`

ADR-0014 decided that the body checklist is a render of the spec's **full** active list, and that "drift between source and contract is impossible by construction". That decision is right about the render and silent about the selection. This ADR keeps the render and supplies the selection.

## Decision

### 1. The spec's criteria section is grouped by the requirement they serve

`## Testable Acceptance Criteria` holds one subsection per slice, headed by the id of the requirement the criteria serve:

```markdown
## Testable Acceptance Criteria

### FR-1 — CLI add
- [ ] CLI `add "buy milk"` creates a todo, prints its id, persists to `.todo.json`.
- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.

### FR-2 — CLI list
- [ ] CLI `list` with no todos prints nothing and exits 0.
```

`## Functional Requirements` and `## User Stories` items carry the ids the subsections name (`FR-1:`, `US-1:`). The two spec sections gain the machine-readable link they have never had: a criterion's owning requirement is the subsection it sits under.

The group id is the heading's leading id-shaped run, not its first whitespace token. A token taken verbatim would spell one requirement two ways — `### FR-1 — CLI add` yields `FR-1` but `### FR-1: CLI add` yields `FR-1:` — and the join in § 2 would then fail silently onto the full-list fallback, which is the defect this ADR removes. The rule:

- The id is the leading run of `[A-Za-z0-9_.-]` characters, after paired markdown emphasis (`**x**`, `*x*`, `__x__`, `_x_`, `` `x` ``) is removed. Emphasis *pairs* are stripped; a lone `_` between word characters is not, so `FR_1` is an id and not the number one.
- The heading text is the remainder of the line, with at most one separator character (`-`, `—`, `–`, `:`) and its surrounding whitespace trimmed.
- A heading with no id-shaped run has no group; the parser ignores it.

So all four natural spellings — `### FR-1 — CLI add`, `### FR-1 - CLI add`, `### FR-1: CLI add`, `### FR-1—CLI add` — yield the id `FR-1` and the heading text `CLI add`.

Group ids are expected to be unique within a spec. The parser does not enforce it: a spec with two subsections sharing an id yields two groups with that id, and a consumer resolving by id finds the first. That is a spec defect, and § 4's criterion check surfaces it rather than hiding it.

The grouping is authored once, by the spec author, as the groups the criteria naturally fall into. It replaces per-criterion tagging: the author writes each criterion under its requirement rather than naming its requirement on every line.

`lib/ticket-file.ts:parseAcceptanceCriterionLine` already ignores `###` lines, so a grouped spec still parses to today's flat active list. Grouping is therefore additive — a spec that gains subsections keeps working until the rest of this ADR lands.

### 2. A ticket's checklist is its own group's criteria

A ticket carries the id of the group it owns, and its `- [ ]` checklist is the render of that group's active criteria. The ticket producer (the `l3sf-to-tickets` fork and the `l3sf_to_tickets` bridge) writes the group id as a pointer in the Y-shape preamble:

```markdown
**Acceptance criteria:** FR-2
```

The pointer is a key, not content. The criteria are always a render of the spec — the engine resolves the pointer to a group in `spec.md` and renders that group's criteria. A pointer that resolves to no group, or a ticket with no pointer, falls back to today's behaviour: the full active list. Specs without groups and tickets without pointers are unaffected, so this lands without a migration.

### 3. The T06/T09 render selects the ticket's group

`renderAcceptanceChecklist` gains the ticket's group as a selection input, separate from `mode`:

- `replace` writes the group's active criteria.
- `append` writes the existing body items plus the group's criteria not already present — the same merge strategy, restricted to the group.
- The `### Dropped` subsection carries the group's dropped criteria.

ADR-0014's invariant survives: the body checklist is still a render, never a second source. Only the selection changes, and the selection is a pointer the engine resolves against the spec.

### 4. Verify verifies the ticket's criteria, and the engine checks them

The verify role's contract changes from "every criterion in the spec" to "the criteria in this ticket's checklist":

- The role's criterion set is the ticket's checklist. It reports one entry per criterion the ticket owns.
- A criterion the ticket owns that was not exercised is `not_run` or `blocked`, and routes to T23 as today.
- A criterion the ticket does not own is not in scope and gets no entry.

The engine cross-checks the returned set against the ticket's own: a `criterion_id` the ticket does not own is refused, the same way the slice-level refusal (`TICKET_NO_ACCEPTANCE_CRITERIA`) refuses a ticket with no criteria. This closes the recorded gap that "an envelope whose `criterion_id` appears nowhere in the spec is still accepted".

T20 becomes reachable for a slice: when the ticket's own criteria all pass, verification passes.

### 5. The bridge and the fork cut tickets from the groups

When the spec has groups, one ticket per group, titled from the group's requirement. When it does not, the current `## Functional Requirements` / `## User Stories` cutting, unchanged. Both writers share the engine's parser, so the bridge and the engine cannot disagree about which criteria a group holds.

## Consequences

**Amends ADR-0014.** The decision "the ticket body's `- [ ]` checklist is a render of `spec.md ## Testable Acceptance Criteria`" becomes "a render of the subset of `spec.md ## Testable Acceptance Criteria` that the ticket's group holds". The render stays a render — drift between the spec and the body remains impossible by construction — and the selection becomes explicit.

**Amends ADR-0018's per-ticket narrowing precedent, in one respect.** ADR-0018 narrowed the feature-wide `## Applicable ADRs` per slice with a *conservative* rule: include every parent ADR, exclude only one the slice demonstrably does not touch, and record the rationale in an audit-trail `note` event. Criteria need the opposite rule. A redundant ADR is harmless; a foreign acceptance criterion is not — it makes the ticket unverifiable and the verification unreportable. So the criterion set is exact, not conservative. The mechanism is the same one ADR-0018 established: a per-ticket narrowing the engine renders at T06/T09.

**Enables, but does not commit to, spec coverage checking at the gate.** Once the spec's two sections are linked, the engine can require every requirement to carry at least one criterion and refuse the spec that does not. That is the gap `.scratch/corridor-2026-10-22/issues/09-…md:32` describes. It is a follow-up decision, not part of this one.

**The verify role's criterion set shrinks.** From the spec's whole list to the ticket's own. The role's prompt changes, and the verification record joins against the ticket rather than the feature.

**A spec author now writes groups.** The 18-section template's eighth element gains an expected shape. `intent.md`'s `## Testable Acceptance Criteria` carries the grouping; `lib/spec-workflow/refine.ts` lifts it into `spec.md`; the refine role's prompt states the expectation.

**Backwards compatible.** A spec without groups, or a ticket without a pointer, keeps today's behaviour at every layer. Nothing in this ADR changes a running system's behaviour until a spec adopts groups.

**Costs.** The parse and render paths gain a group dimension; the ticket body gains a preamble field; three producers (the fork, the bridge, the T06 render) and three consumers (implement, review, verify) change what they read as the contract. The verify role's prompt change is the largest behavioural edit, and it is the one the sweep measured.

## Evidence

QA sweep, 2026-10-27 (`/tmp/qa-todo-app`, `todo-app/04`, `Ornith-1.5-35B-A3B-GGUF-Q4_K_M @ lemonade`), full trace in `.scratch/qa-e2e-2026-10-27/REPORT.md`:

```
$ for f in .scratch/todo-app/issues/*.md; do printf "%s: " "$(basename $f | cut -c1-2)"; grep -c '^- \[ \]' "$f"; done
01: 13   02: 13   03: 13   04: 13   05: 13   06: 13   07: 13
08: 13   09: 13   10: 13   11: 13   12: 13   13: 13   14: 13
```

T06's render note, identical for every ticket:

```
"reason":"acceptance-criteria checklist replaced from spec.md (spec_version=1.0.0, acceptance_criteria_version=1.0.0, active=13, dropped=0)"
```

The verification that routed to T23:

```
"reason":"AC-1, AC-7, and the CLI facet of AC-13 pass. The other 10 acceptance criteria are out of scope for this commit (scoped to the add command per T02/T11) and are not_run. No product failure. Human must accept the out-of-scope not_run criteria. [verification: blocked; commit 6b972a4775b164bcd54eeae0a518f99f1ace1254; unverified criteria: AC-2 (No 'list' command exists; out of scope for this ticket (belongs to #05).); …]"
```

Current code, cited above:

- `lib/ticket-file.ts:1090-1105` — `ParsedAcceptanceCriterion`, four fields, no requirement link.
- `lib/ticket-file.ts:1346-1382` — `renderAcceptanceChecklist`; `:1359-1362` writes the spec's full active list under `replace`.
- `lib/ticket-file.ts:1410-1477` — `computeAcceptanceChecklistUpdate`; the body rebuild and the audit note.
- `lib/engine/verbs/dispatch.ts:1398-1403` — replace-vs-append keyed on a prior render note; `:1464-1470` the T06 call; `:674-688` the slice-level refusal.
- `lib/spec-workflow/to-tickets.ts:59-64,69-116,147-205` — candidate items, slicing, and the checklist render that lifts the full active list.
- `lib/spec-workflow/refine.ts:207-230` — `normaliseAcceptanceCriteria`; the AC section is lifted independently of the FR section, so no link is ever written.
- `lib/engine/langgraph/prompts/l3sf-verify.md:24,43,44` — the verify role's contract.
- `lib/verify-analysis.ts:87-97,165-171` — `criterion_id` is free-form; `allCriteriaPassed` requires every returned row to be `passed`.
- `lib/orchestrator-decide.ts:1562-1592` — T20's guard.
- `docs/adr/0014-single-ac-source-of-truth.md:51-53` — the render table this ADR amends.
- `docs/adr/0018-thin-ticket-source-pointer.md:98-102` — the per-ticket narrowing precedent.
