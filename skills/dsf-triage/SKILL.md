---
name: triage
display_name: Triage
description: Move tickets in this repo through a small DSF-aligned triage flow: classify with work-type/urgency/impact, check duplication and prior rejections, and propose exactly one DSF Canonical ticket state — needs-info, ready-to-spec, or wontfix.
disable-model-invocation: true
---

# Triage

Triage tickets on the local-markdown tracker at `.scratch/<feature>/issues/*.md` and propose exactly one DSF Canonical ticket state per request — `needs-info` (T01), `ready-to-spec` (T02), or `wontfix` (T03). The vocabulary here is the **canonical state vocabulary** (`lib/state-machine.ts` `TICKET_STATES`), never the legacy matt-pocock triage labels. The five-role table in `docs/agents/triage-labels.md` is a compat record for other dev skills; it is not this skill's vocabulary.

If a request needs fleshing out, route it to `ready-to-spec` and let the Refine flow produce the durable, versioned specification. **That specification is the DSF agent brief** — triage does not write briefs. If a request is missing essential context, route it to `needs-info` with a Triage Notes template (below). Refining is the Refine flow's job; it never happens here.

A modified, one-way fork of matt-pocock's `triage` skill (upstream https://github.com/mattpocock/skills), customised for DSF's Canonical ticket states and the local-markdown tracker. Not kept in sync with upstream; treat local edits as the source of truth. See `docs/agents/issue-tracker.md` for the tracker layout and `docs/agents/triage-labels.md` for the role vocabulary.

## Roles (DSF Canonical ticket states only)

This skill proposes **exactly three** outcomes, each a canonical state in `TICKET_STATES`:

| Outcome | Transition | Meaning                                                                          |
| ------- | ---------- | -------------------------------------------------------------------------------- |
| `needs-info` (T01)    | `needs-triage` → `needs-info`     | Request is valid; missing essential context. Return specific, actionable questions. |
| `ready-to-spec` (T02) | `needs-triage` → `ready-to-spec`  | Request is valid, in scope, and complete enough to specify. The Refine flow takes over. |
| `wontfix` (T03)       | `needs-triage` → `wontfix`        | Duplicate, invalid, out of scope, or already implemented. Record the rationale.      |

The legacy matt-pocock labels `ready-for-agent` and `ready-for-human` **never appear as applied labels**. This skill must not propose either of them. The five-role → DSF-state bridge (`ready-for-agent` → `ready-to-spec`, `ready-for-human` → `spec-awaiting-human`) lives in `skills/dsf-setup-matt-pocock-skills/triage-labels.md` and is for the vendored setup/upstream skills; it does not affect this skill.

Every triaged ticket carries a **classification** alongside its proposed state:

- **Work type** (`feature` / `bug` / `refactor` / `chore` / `docs` / `test`) — shared with `lib/triage-analysis.ts` `WORK_TYPES`.
- **Urgency** (`low` / `medium` / `high` / `critical`) — when this needs handling.
- **Impact** (`low` / `medium` / `high`) — blast radius if the issue is real.
- **Dependencies** (list of areas) and **risks** (list of risks) — honest, optional.

Use the work-type vocabulary verbatim; the runtime Triage Sub-agent parses it. If you don't know `impact`, pick `low` and call out the uncertainty.

## Grilling split — triage does not refine

This skill **never invokes the grilling or domain-modeling skills**. Sharpening a request into shape is the Refine Sub-agent's responsibility inside the refinement gate (T06 — `ready-to-spec` → `spec-awaiting-human`). The durable, versioned specification produced after `ready-to-spec` is the DSF agent brief; triage does not write briefs and does not re-add a brief-writing step. The five-role upstream layout had a grilling step; this fork splits it out:

- **Request needs fleshing out (a domain concept, a design question, or a behaviour gap)?** Propose `ready-to-spec`. The Refine flow sharpens it there.
- **Missing essential context (no reproducer for a bug, no clear scope, no acceptance hint)?** Propose `needs-info` with the triage-notes template (below). Be specific — "please provide more info" is not actionable.
- **Resolving terminology or codifying a domain decision?** Out of scope. Route to `ready-to-spec` (Refine flow) and never invoke the `domain-modeling` skill from triage.

Never call the `grilling` or `domain-modeling` skills. Never edit `GLOSSARY.md` or ADRs from triage. Those belong to the Refine flow.

## Out-of-scope knowledge base (rejected enhancements)

The out-of-scope KB at `.scratch/out-of-scope/<concept>.md` is the institutional memory of **rejected enhancement requests**. It serves two purposes:

1. A future request that resembles a prior rejection surfaces the previous decision and reasoning instead of re-litigating it.
2. A duplicate request is recorded against the same concept file, not the prior ticket, so the rejection history travels with the concept.

**Rules:**

- **One file per concept**, not per ticket. The filename is a domain concept (`audit-logging`, `typeorm-adapter`, …) that groups every prior request.
- **Written only for rejected enhancements.** Bug fixes are not enhancement rejections; out-of-scope enhancements are.
- **Never written for already-implemented requests.** Already-implemented requests close with a pointer to the code instead. The dedup checks must not see a built feature recorded as a rejection.
- **Read during gather-context.** When triaging a new request, scan `.scratch/out-of-scope/*.md` for any concept it resembles. A match is surfaced to the maintainer with three choices:
  - **Confirm** — the prior reasoning still holds; record the new request under the existing concept file and route to `wontfix`.
  - **Reconsider** — context has changed; route to `ready-to-spec` and let the Refine flow start fresh.
  - **Disagree** — the new request is different enough that it does not belong under that concept; proceed without recording.

**Concept-file format (relaxed design note):**

```markdown
# <concept-name>

**Decision:** rejected as out of scope on YYYY-MM-DD.

**Reason:** substantive reasoning referencing project scope, technical constraints, or strategy.

## Prior requests

- `.scratch/<feature>/issues/<NN>-<slug>.md` — one-line summary; rejected because <why>.
- `.scratch/<other-feature>/issues/<NN>-<slug>.md` — one-line summary; rejected because <why>.
```

A rejected enhancement that has **no related ticket** (purely a design note from the maintainer) is also allowed, but every entry under `## Prior requests` is sourced from a real ticket file.

## Interactive operations

The skill is invoked by the maintainer with natural language. The maintainer runs `/triage` and describes what they want; interpret and act.

### Show what needs attention

Present three buckets, oldest first, by scanning `.scratch/<feature>/issues/*.md`:

1. **Untriaged** — `Status: needs-triage` with no Triage Notes appended under `## Comments` yet.
2. **`needs-triage` in progress** — `Status: needs-triage` with at least one Triage Notes entry but no proposed outcome recorded.
3. **`needs-info` with reporter activity since the last triage notes** — `Status: needs-info` and a `## Comments` entry newer than the most recent Triage Notes.

Show counts and a one-line summary per item. Let the maintainer pick. A ticket is "never-triaged" when its `Status:` is `needs-triage` and no Triage Notes section has been written.

### Triage a specific ticket

The maintainer names a ticket (path or `NN` within a feature directory). Resolve the path, read the ticket file (status, body, comments), then:

1. **Gather context.** Read the full ticket (body, comments, `Status:`, `## Audit`). Parse any prior triage notes so you don't re-ask resolved questions. Explore the codebase using the project's domain glossary (`GLOSSARY.md`) and respect any ADRs in `docs/adr/` that touch the area. Run two checks against the codebase:
   - **(a) Redundancy**: search for an existing implementation of the requested behavior by domain concept (not just the request's wording). Report where you looked. If found, it's an **already-implemented** `wontfix` (step 2 below) — no `.out-of-scope/` write.
   - **(b) Prior rejection**: read `.scratch/out-of-scope/*.md` and surface any concept that resembles this request. Offer confirm / reconsider / disagree as above.
2. **Recommend.** Tell the maintainer your classification (work type, urgency, impact, dependencies, risks) and your proposed state with reasoning, plus a brief codebase summary relevant to the request (including whether it's already implemented or resembles a prior rejection). Wait for direction.
3. **Verify the claim.** Read-only static verification only — confirm the redundancy search hit by quoting the code path; confirm the prior-rejection match by quoting the concept file. Reproduction of bugs or running tests is **out of triage**: it is the Verify Sub-agent's job downstream.
4. **Apply the outcome.** Once the maintainer directs:
   - `ready-to-spec` — update the ticket's `Status:` to `ready-to-spec` and append a Triage Notes entry (disclaimer + state, classification, brief rationale).
   - `needs-info` — update the ticket's `Status:` to `needs-info` and append a Triage Notes entry with the template below. When the reporter replies, a new triage round resumes the session (see "Resume a previous session") and routes the ticket onward.
   - `wontfix` — depends on why:
     - **Duplicate**: set `Status: wontfix` and reference the related ticket path in the Triage Notes entry. The Orchestrator refuses a duplicate `wontfix` without a named related ticket.
     - **Already implemented**: set `Status: wontfix` and point to where the behavior lives. **Do not** write to `.scratch/out-of-scope/`.
     - **Rejected enhancement**: write or update `.scratch/out-of-scope/<concept>.md` with the decision and reason; reference the new concept file in the Triage Notes entry; set `Status: wontfix`.
     - **Out of scope (other)**: set `Status: wontfix` and explain; do not write to `.scratch/out-of-scope/` unless it falls under an existing concept.
   - `needs-triage` — apply only as an explicit intermediate. Optional comment if there's partial progress.

### Resume a previous session

If prior Triage Notes exist on the ticket, read them, check whether the reporter has answered any outstanding questions (new entries under `## Comments` newer than the most recent Triage Notes), and present an updated picture before continuing. Don't re-ask resolved questions.

## Quick state override

If the maintainer says "move `.scratch/dsf-v0/issues/03-foo.md` to `ready-to-spec`", trust them and apply it directly. Confirm what you're about to do (role change, comment, audit event), then act. Skip grilling. Two writes happen:

1. **Update `Status:`** at the top of the ticket file to the new state.
2. **Append an audit `note` event** under `## Audit` with the actor, the override reason, and a timestamp. The audit log is append-only; an override must record its existence so the append-only invariant holds.

If the new state is `ready-to-spec` and the ticket has no refinement yet, ask whether they want a stub Triage Notes entry or whether they are handing off to the Refine flow cold.

## Comment format and the AI-generated disclaimer

Every comment posted to the tracker during triage — Triage Notes entries, audit `note` events, replies under `## Comments` — **must** start with this disclaimer:

```
> *This was generated by AI during triage.*
```

A human-written maintainer comment does not need the disclaimer; if the maintainer is dictating the comment via this skill, the disclaimer is still required because the skill is posting it.

## Needs-info template

When proposing `needs-info`, append under `## Comments` (or under a new `## Triage Notes` heading that becomes the durable record of this triage session):

```markdown
## Triage Notes

**What we've established so far:**

- point 1
- point 2

**What we still need from you (@reporter):**

- question 1 (specific, actionable — "please provide more info" is not allowed)
- question 2
```

Capture everything resolved during prior triage rounds under "established so far" so the work isn't lost. Questions must be specific and actionable.

## Local-tracker adaptation

- **State** lives in the `Status:` line near the top of the ticket file.
- **Triage notes and conversation history** append under `## Comments` at the bottom of the file.
- **Audit events** (the append-only invariant) append under `## Audit` after `## Comments`. An override's audit `note` event lives there.
- **TICKET_STATES** is the single source of truth for what state strings the ticket may carry. Imported from `lib/state-machine.ts`. Any `Status:` value outside `TICKET_STATES` is a contract violation — refuse and ask the maintainer.
- **Classification values** (work type, urgency, impact) are the `WORK_TYPES`, `URGENCY_LEVELS`, and `IMPACT_LEVELS` from `lib/triage-analysis.ts`. Use them verbatim.
- **Duplicate reporting** must name the related ticket path. A duplicate `wontfix` without a named related ticket is refused — the same rule the runtime Triage Sub-agent enforces.
- **External pull requests** are not a request surface here. The local-markdown tracker has no PR concept; "triage a PR" is out of scope.
