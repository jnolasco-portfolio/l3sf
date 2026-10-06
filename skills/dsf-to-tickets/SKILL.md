---
name: dsf-to-tickets
display_name: To Tickets
description: Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to the configured tracker (edges as text in one file per ticket locally, or native blocking links on a real tracker).
disable-model-invocation: true
---

# To Tickets

Break a plan, spec, or conversation into a set of **tickets**: tracer-bullet vertical slices, each declaring the tickets that **block** it.

The issue tracker and triage label vocabulary should have been provided to you. If not, tell the user to run `/dsf-setup-matt-pocock-skills`.

**Provenance:** a vendored, modified fork of matt-pocock's `to-tickets` skill (upstream https://github.com/mattpocock/skills), customized for the DSF ticket shape per the four DSF Adaptations below; not kept in sync with upstream, treat local edits as the source of truth.

## DSF Adaptation

The upstream `to-tickets` publishes tickets with the `ready-for-agent` label and skips triage. DSF diverges on four points; together they are the contract for this skill.

- **Ticket status**: `Status: needs-triage` (not `ready-for-agent` from upstream). `dsf-triage` classifies.
- **Y-shape body** (ADR-0018): each ticket carries `**Source:**` (parent spec path — `.scratch/<feature>/spec.md`, the durable version produced by `dsf-refine` after `dsf-to-spec` auto-chains), `**Research:**`, `**Resolved Libraries:**`, `**Applicable ADRs:**`, `**Blocked by:**`, an AC checklist lifted from the parent, and `## Audit`. **No inline `## Spec` block.** `dsf-refine` uses source-pointer-lift to read `spec.md` at lift time.
- **`## Audit` required** (per `lib/ticket-file.ts`). The audit log is append-only.
- **Local tracker fully wired; real trackers deferred**: DSF only ships the local-markdown tracker end-to-end. The `issue-template` shape is upstream-correct but is not yet wired.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a reference (a spec path, an issue number or URL) as an argument, fetch it and read its full body and comments. When slicing a spec produced by `dsf-to-spec`, fetch `.scratch/<feature>/spec.md` and read its 18 sections directly.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests): vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first

</vertical-slice-rules>

Give each ticket its **blocking edges**: the other tickets that must complete before it can start. A ticket with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change (rename a column, retype a shared symbol) whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own ticket blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a ticket blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify ticket; green is promised only there.

### 4. Quiz the user

Present the proposed breakdown as a numbered list. For each ticket, show:

- **Title**: short descriptive name
- **Blocked by**: which other tickets (if any) must complete first
- **What it delivers**: the end-to-end behaviour this ticket makes work

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the blocking edges correct: does each ticket only depend on tickets that genuinely gate it?
- Should any tickets be merged or split further?

Iterate until the user approves the breakdown.

### 5. Publish the tickets to the configured tracker

Publish the approved tickets. **How** depends on the tracker `/dsf-setup-matt-pocock-skills` configured; the tickets are the same either way, only the shape of the blocking edges changes:

- **Local files** → write one file per ticket under `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01` in dependency order (blockers first). Each file's "Blocked by" lists the numbers/titles it depends on. Use the per-ticket file template below: one ticket per file, never a single combined file.
- **A real issue tracker (GitHub, Linear, …)** → publish one issue per ticket in dependency order (blockers first) so each ticket's blocking edges can reference real identifiers. Use the platform's native blocking / sub-issue relationship where it has one; otherwise set each ticket's "Blocked by" to the blocking issues.

Work the **frontier**: any ticket whose blockers are all done. For a purely linear chain that means top to bottom.

Do NOT close or modify any parent issue.

<local-ticket-template>

# <NN>: <Ticket title>

**What to build:** the end-to-end behaviour this ticket makes work, from the user's perspective, not a layer-by-layer implementation list.
**Source:** <path-to-parent-spec-or-plan>
**Research:** context7=N queries, web_search=N queries, anchors=N
**Resolved Libraries:** name@version (context7_id), name@version (context7_id)
**Applicable ADRs:** ADR-XXXX, ADR-XXXX, ADR-XXXX
**Blocked by:** the numbers/titles of the tickets that gate this one, or "None (can start immediately)".

Status: needs-triage

- [ ] Acceptance criterion 1 (lifted from parent spec ## Testable Acceptance Criteria)
- [ ] Acceptance criterion 2
- [ ] Acceptance criterion 3

## Audit

</local-ticket-template>

The `## Spec` block is intentionally absent. `dsf-refine` follows `**Source:**` to lift the 18 sections from the file at the Source pointer at lift time (ADR-0018, source-pointer-lift). In the dsf-to-spec chain, that file is `spec.md` (the durable version produced after `dsf-to-spec` auto-chains to `dsf-refine`, ADR-0020).

**Body checklist is a render, not a source (ADR-0014).** The `- [ ]` checklist at the top of the ticket body is a render of `spec.md ## Testable Acceptance Criteria`. The Engine regenerates the checklist on T06 (replace) and T09 (append) via `regenerateAcceptanceChecklist` in `lib/ticket-file.ts`. The `dsf-to-tickets` template's checklist is the pre-refine draft; once refine writes spec.md and T06 fires, the body checklist is replaced with the spec's active ACs (markers stripped) and dropped items move to a `### Dropped` subsection.
- **Changelog is written by refine, not to-tickets (ADR-0015).** `dsf-to-tickets` does not write `## Changelog` entries; `dsf-refine` appends them when it writes spec.md.

<issue-template>

## Parent

A reference to the parent issue on the tracker (if the source was an existing issue, otherwise omit this section).

## What to build

The end-to-end behaviour this ticket makes work, from the user's perspective, not layer-by-layer implementation.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Blocked by

- A reference to each blocking ticket, or "None (can start immediately)".

</issue-template>

In either form, avoid specific file paths or code snippets: they go stale fast. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it and note briefly that it came from a prototype. Trim to the decision-rich parts, not a working demo, just the important bits.

## Hard rules

- **Ticket shape**: `Status: needs-triage`. Never any of the upstream triage role labels — triage is the gate.
- **Y-shape body**: title + what-to-build + `**Source:**` + `**Research:**` + `**Resolved Libraries:**` + `**Applicable ADRs:**` + blocked-by + AC checklist + `## Audit`. No `## Spec` block inline (ADR-0018).
- **`**Source:**` is required** unless the source is the conversation itself; in that case use `**Source:** conversation` and let `dsf-to-spec` cover the rest. To-tickets should always have a real source path.
- **One ticket per file**: never combine tickets into a single file.
- **Blockers declared**: every ticket's blocking edges are explicit, never implicit.
- **AC checklist content**: lifted from the parent spec's `## Testable Acceptance Criteria`. Do not author new criteria; the parent's AC list is the source.
- **Triage-and-refine consumer**: the ticket's `**Source:**` is input for triage to inform classification (triage may read the parent). Refine uses source-pointer-lift to read the file at the Source pointer and write the durable `spec.md` (overwrite on a T09 round).
- **`**Source:**` path**: in the dsf-to-spec chain, the parent is `.scratch/<feature>/spec.md` (the durable version produced by `dsf-refine` after `dsf-to-spec` auto-chains). The ticket names that path so refine and triage read the durable spec, not the interview draft.
