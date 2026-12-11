---
status: accepted
---

# Spec-ticket chain coherence: lift to-spec content into refine, refuse thin tickets

`l3sf-refine` lifts the inline `## Spec` and `## L3SF Supplement` blocks written
by `l3sf-to-spec` (and now `l3sf-to-tickets`) into the 15-section durable spec
at `.scratch/<feature>/spec.md` via a structural 7→15 mapping. Tickets that
reach `ready-to-spec` without a `## Spec` block and without a `## L3SF
Supplement` block are refused with T07 (`needs-info`). Two refine section
headings are renamed where they 1:1 overlap with to-spec headings: `Goals and
Non-Goals` → `Out of Scope`, `User or System Behavior` → `Solution`. Machine
names are now aligned with their canonical headings:
`out_of_scope` (was `goals_and_non_goals`), `solution` (was `user_or_system_behavior`).
15-element contract surface is otherwise untouched.

## Context

The chain `l3sf-setup-matt-pocock-skills` → `l3sf-grill-with-docs` (optional) →
`l3sf-to-spec` (or `l3sf-to-tickets`) → triage → refine → ready-to-implement is
logically consistent — each step's output is the next step's required input —
but the to-spec → refine boundary does redundant work and exposes drift
risk:

- **Redundancy.** `l3sf-to-spec` writes 7 inline spec sections + a 3+extras
  `## L3SF Supplement` block in the ticket body. `l3sf-refine` discards that
  content (per its old "Triage-only consumer" hard rule) and re-derives 15
  sections from the conversation. The to-spec output covers 12 of the 15
  refine sections almost verbatim; the re-derivation is wasted work.
- **Drift risk.** Acceptance criteria live in three places: the supplement's
  `### Acceptance Criteria`, the ticket body's `- [ ]` checklist, and
  `spec.md` `## Testable Acceptance Criteria`. Implementer's contract is the
  spec.md list, but the source of truth is split. Out of scope for this ADR;
  follows naturally from the lift.
- **No provenance.** When refine discards the to-spec content, the spec.md
  sections have no upstream. A reviewer auditing "what conversation produced
  this requirement" cannot trace it.
- **Ticket shape divergence.** `l3sf-to-spec` writes rich inline spec; the
  `l3sf-to-tickets` local template writes only `What to build` + `Blocked by`
  + acceptance checkboxes. Triage sees very different context for the two
  sources.

## Decision

Adopt the hard-lift model for MVP. Refine is structurally bound to lift
to-spec content when present.

**Section mapping (source → spec.md).** The 7 inline sections + 3 always-3
supplement + 7 surfaced extras map into the 15 refine sections per the table
in `skills/l3sf-refine/SKILL.md` step 2. Mapping is verbatim — refine copies
the source content as the first draft of each target section, then grounds
and writes. `Further Notes` is preserved under a `## Source notes` appendix;
the 15 required sections stay clean.

**Thin-ticket refusal.** When the ticket body has neither a `## Spec` block
nor a `## L3SF Supplement` block, refine returns T07 (`needs-info`)
immediately. The envelope's `reason` names the missing surface. The chain is
never silently bypassed.

**`l3sf-to-tickets` template.** The local ticket template gains a `## Spec`
block with 7 stub sections (TBD placeholders or links to the source plan).
This addresses the shape-divergence problem in the same patch. Tickets from
`l3sf-to-tickets` are no longer thin by the refusal rule, but the maintainer
remains responsible for filling the stubs.

**Heading renames.** Two refine headings renamed where they 1:1 overlap with
to-spec inline headings: `Goals and Non-Goals` → `Out of Scope`; `User or
System Behavior` → `Solution`. Machine names in `SPEC_ELEMENTS` and the
`SPEC_SECTION_HEADINGS` map are unchanged — only the rendered heading text
moves. The renames touch `lib/refine-analysis.ts`, the l3sf-refine SKILL.md
template list, and two test fixtures.

## Consequences

- **Faster refine passes** when the ticket came from to-spec or to-tickets:
  the conversation re-derivation is replaced by a lift.
- **Single source of truth for the spec** once the lift lands — spec.md is
  the durable form; the ticket body is the upstream. (G2 — single AC source
  of truth — is a follow-up.)
- **Known provenance** for every spec.md section: the section names where it
  came from in the ticket body, and the `## Source notes` appendix for any
  `Further Notes` content.
- **Lift is a new procedural step with bugs.** The section mapping has fold
  cases (User Stories + Implementation Decisions → Functional Requirements)
  and fan-out cases (Testing Decisions → NFR + AC) that the Refine Sub-agent
  must handle honestly. A bad fold is a real failure mode.
- **`l3sf-to-spec` and `l3sf-to-tickets` co-evolve with refine's lift.** If
  the source template changes, refine's mapping table must update in lockstep.
  The two skills now share a contract surface.
- **Renames touch downstream consumers by heading text only.** l3sf-verify,
  l3sf-review, l3sf-implement reference headings by name where they describe
  behavior; none depend on the two renamed headings.

## Considered alternatives

- **Status quo (refine ignores to-spec).** Rejected: redundant work, drift
  risk, no provenance. The lift is a structural improvement worth the
  co-evolution cost.
- **Soft inheritance (refine consults to-spec, not bound to it).** Strongly
  considered; deferred. The MVP favors structural consistency so the chain
  is unambiguous. A future ADR can soften the lift to drafting material:
  the 15 sections remain the durable form, but refine is free to ignore
  or rewrite any lifted content. This is a known follow-up; tracked in
  `## Future` below.
- **Drop the to-spec inline spec entirely; let refine do everything.**
  Rejected: triage loses rich classification context; to-spec's value
  collapses to "it published a ticket." The lift preserves to-spec's role
  at the chain head.
- **Unify the l3sf-to-spec and l3sf-to-tickets ticket bodies in one template.**
  Out of scope for this ADR. The two skills serve different inputs
  (conversation vs. plan); a single template would conflate them. The
  current patch unifies the `## Spec` block across both, which is the
  minimum-viable shape alignment.
- **Adopt to-spec's section list as the spec.md structure (rename 4+ refine
  headings, including fan-in cases).** Rejected: the fan-in renames
  (`Functional Requirements` ← User Stories + Implementation Decisions) have
  no clean 1:1 target; renaming would lose the fan-in distinction. Two
  renames are the maximum that lands cleanly.

## Future

- **Soften the lift.** When MVP consistency pressure relaxes, change the
  lift from structural to consultative. The 15 sections stay the durable
  form; refine is no longer bound by the 7→15 mapping. Tickets without
  inline content stop triggering T07. The lift becomes a drafting aid, not
  a contract.
- **Single AC source of truth (G2).** _Landed as ADR-0014._ The spec.md AC
  list is the contract; the ticket body checklist is a render, regenerated
  on every T06 / T09 via `computeAcceptanceChecklistUpdate` in
  `lib/ticket-file.ts` and wired into `dispatchUnderLock`.
- **Versioned changelog (G3).** _Landed as ADR-0015._ The `## Changelog`
  section in `spec.md` records per-version changes; `appendChangelogEntry`
  in `lib/refine-spec.ts` handles the format.

## Superseded by

- **ADR-0016** — 18-section spec template replaces 15-section template. The 7→15 fold is no longer needed; to-spec writes 18 sections inline.
- **ADR-0018** — thin-ticket + source-pointer model. Refines this ADR's T07 refusal rule to accept `**Source:**` as a valid source surface alongside `## Spec` and `## L3SF Supplement`.
