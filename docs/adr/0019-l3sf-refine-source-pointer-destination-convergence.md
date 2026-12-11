---
status: accepted
---

# l3sf-refine source-pointer-lift: source path may equal destination

`l3sf-to-spec` writes spec.md at `.scratch/<feature>/spec.md`. `l3sf-to-tickets` tickets carry `**Source:** .scratch/<feature>/spec.md` — the file `l3sf-to-spec` wrote. `l3sf-refine`'s source-pointer-lift reads that file and overwrites it with the research-augmented, repo-grounded, AC-marked refined version. In the l3sf-to-spec chain, the source path equals the destination path. Refine's contract is unchanged: read source, augment, write destination. spec.md creation by `l3sf-to-spec` is pre-state-machine and produces no ticket audit event; refine's overwrite is recorded in spec.md's `## Changelog` (ADR-0015).

## Context

Before commit `90750e2`, `l3sf-to-spec` produced a ticket at `.scratch/<feature>/issues/<NN>-<slug>.md` with an inline 18-section spec under `## Spec`. `l3sf-to-tickets` tickets pointed at that inline spec via ADR-0018's source-pointer-lift, but the source-pointer and the spec lived in different files — the ticket body was the source; refine wrote a separate spec.md.

After `90750e2`, `l3sf-to-spec` writes spec.md directly. `l3sf-to-tickets` tickets reference spec.md via `**Source:** .scratch/<feature>/spec.md`. Refine's source-pointer-lift still reads the source and writes spec.md — but now the source file and the destination file are the same path.

Three design questions follow:

**D.** When refine runs source-pointer-lift on a spec.md `l3sf-to-spec` already wrote, should refine (a) overwrite spec.md with research-augmented content, (b) validate the ticket's ACs against spec.md and skip the write, or (c) write a per-ticket refined spec?

**E.** spec.md creation by `l3sf-to-spec` happens before any ticket exists. The append-only audit invariant applies to tickets (ADR-0006). Should spec.md creation produce (a) no audit event with documented exception, (b) an audit event recorded by intake on the parent ticket when `**Source:**` is set, or (c) a separate audit log for spec.md?

**F.** ADR-0018 says "Refine follows `**Source:**` to lift the 18 sections from the parent spec at lift time (source-pointer-lift)." Does the source==destination convergence change that contract?

## Decision

**D → (a).** Refine overwrites spec.md. The source-pointer-lift path reads spec.md into memory as the first draft, runs the research phase (ADR-0017), grounds in the repo, adds per-AC markers and a `## Source notes` appendix, then writes spec.md back to the same path. `l3sf-to-spec`'s output is the input; refine's output replaces it. This is the existing source-pointer-lift contract; the convergence changes nothing about refine's behavior, only about what refine reads (a file `l3sf-to-spec` wrote rather than an inline ticket-body block).

**E → (a).** No audit event for spec.md creation. `l3sf-to-spec` is a conversation-driven skill that runs before any ticket exists. The append-only audit invariant applies to tickets per ADR-0006; spec.md is not a ticket. Refine's overwrite is recorded in spec.md's `## Changelog` (ADR-0015), which is the audit surface for spec.md. No ticket audit event is needed.

**F → No change.** ADR-0018's source-pointer-lift contract is unchanged. The lift reads source content and copies it into spec.md; the research phase, repo grounding, AC markers, and changelog entry follow. The fact that source-path and destination-path coincide in the `l3sf-to-spec` chain is an emergent property of the new flow, not a contract change to refine or to ADR-0018.

## Considered options

**D:**

- *Overwrite spec.md with research-augmented content* — chosen. Refine's value-add is research + repo grounding + AC markers + changelog. `l3sf-to-spec` produces a draft; refine produces the durable version. Refine's contract per ADR-0018 is to lift source content as the first draft and refine it; the destination is spec.md. In the new chain, source and destination are the same path, which is a normal read-modify-write.
- *Validate and skip the write* — rejected. Refine would lose its research phase, repo grounding, AC markers, and changelog entry. `l3sf-to-spec` does none of those. Skipping the write means tickets lack the durability signals the changelog and audit log provide.
- *Write a per-ticket refined spec* — rejected. spec.md is a feature-scoped canonical source; per-ticket specs would N-dup the 18 sections across the same feature and reintroduce the drift risk ADR-0018 was designed to remove.

**E:**

- *No audit event, documented exception* — chosen. Consistent with ADR-0006 (intake is pre-state-machine and emits no transition-bound audit event). spec.md creation is in the same category: pre-state-machine, no ticket. Refine's overwrite is audited via spec.md's `## Changelog`, which is the right place.
- *Intake records "spec created" on the parent ticket* — rejected. Intake happens after the user submits a ticket; spec.md was created before any ticket. Recording it on a ticket it preceded would misstate the timeline.
- *spec.md gets its own audit log* — rejected. spec.md already has `## Changelog` (ADR-0015) which is its own audit surface. A second audit shape adds complexity without new information.

## Consequences

- `l3sf-refine`'s runtime contract is unchanged. The Orchestrator's T06 transition (per `lib/orchestrator-decide.ts:603`) requires a populated `refine_analysis` with all 18 elements; refine produces that regardless of whether the source is an inline block or spec.md. T06 → `regenerateAcceptanceChecklist` (T06 fire in `lib/engine/verbs/dispatch.ts:342`) regenerates the body checklist from spec.md ACs after refine writes — works because refine still writes spec.md.
- `l3sf-to-spec`'s output is treated as a draft by refine. Refine may rephrase, add research annotations, refine acceptance criteria with markers, and append a changelog entry. The `l3sf-to-spec` draft is not the durable version; the post-refine spec.md is.
- The `**Source:**` field on `l3sf-to-tickets`-origin tickets remains canonical. Triage may read the parent spec via `**Source:**` to inform classification (per ADR-0018); refine reads it to lift content. In the l3sf-to-spec chain, this means reading the `l3sf-to-spec` output as the first draft.
- The audit-log exception in ADR-0006 is a focused exception for intake. spec.md creation joins the same exception category (pre-state-machine, no ticket audit event) but lives in this ADR rather than expanding ADR-0006. ADR-0006's wording is unchanged.

## Supersedes

- None.

## Superseded by

- **ADR-0020** — spec.md rename + auto-chain + T06 fast-forward. The "source path may equal destination" decision no longer holds: `l3sf-to-spec` writes `intent.md`, `l3sf-refine` writes `spec.md`, and the Source pointer (post-auto-chain) points at `spec.md`. Source ≠ destination in the renamed flow.

## References

- ADR-0006 — Intake happens before `needs-triage`. Audit-empty-fields exception for intake events. spec.md creation is in the same exception category but documented here.
- ADR-0015 — spec.md `## Changelog` is the audit surface for spec.md content changes.
- ADR-0016 — 18-section spec template. `l3sf-to-spec` writes 18 sections directly.
- ADR-0017 — Research phase sub-skill. Refine calls `l3sf-research` to populate `## External Dependencies`, `## Codebase Anchors`, etc.
- ADR-0018 — Thin-ticket + source-pointer model. `l3sf-to-tickets` tickets carry `**Source:**`; refine uses source-pointer-lift. ADR-0018's contract is unchanged; this ADR documents the source==destination convergence in the new `l3sf-to-spec` chain.
- `skills/l3sf-to-spec/SKILL.md` — writes spec.md at `.scratch/<feature>/spec.md`.
- `skills/l3sf-to-tickets/SKILL.md` — tickets carry `**Source:** .scratch/<feature>/spec.md`.
- `skills/l3sf-refine/SKILL.md` — source-pointer-lift contract; reads source, runs research, writes spec.md.
- `lib/ticket-file.ts:parseAcceptanceCriteriaFromSpec` — the parser the Orchestrator runs against spec.md.
- `lib/engine/verbs/dispatch.ts:regenerateAcceptanceChecklist` — T06 / T09 fire that regenerates the body checklist from spec.md ACs.