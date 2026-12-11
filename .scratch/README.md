# `.scratch`

These are the L3SF factory's own tickets, specs, and QA reports. They are
tracked because they are evidence: every feature in `lib/` and `skills/` was
driven through the same state machine the tool ships, and these files are the
paper trail.

## Layout

```
<feature>/
  intent.md          the design intent written by the spec-first chain
  spec.md            the 18-section specification, once approved
  issues/NN-*.md     the tickets: acceptance criteria, Status, and ## Audit
  REPORT.md          QA sweeps (optional)
  bug-reports/       defects found during a sweep (optional)
```

## Conventions

- `## Audit` is append-only and engine-owned. Never hand-edit it.
- `**Status:**` holds an L3SF Canonical state, not an upstream role label.
- Ticket numbers restart at `01` inside each feature directory.
- `plan/…` in a `**Source:**` line refers to a local planning document from the
  development of this repository. Those documents are not part of the public
  tree; the ticket remains readable without them.

## Historical tickets

Some early tickets predate the canonical audit format. They carry hand-written
notes under `## Audit` or a decorated status such as
`wontfix (resolved by 01)`. They are kept as history and are not valid input to
the engine.

This is also why `l3sf status` refuses on this repository: the verbs drive
*target* repos, and this directory is an archive, not a live tracker. The
canonical, engine-driven runs live in `corridor-2026-10-22/` and the
`qa-e2e-*` sweeps.

## Why this is public

The tickets show the workflow in use: a ticket arrives, triage classifies it,
refine writes a spec, a human crosses the spec gate, implement lands a commit,
review and verify check it, and a human crosses the merge gate. Every step
writes an audit event.

The QA and corridor directories are full lifecycle runs against a disposable
target repo. They are the raw material behind the "life of a ticket" section in
the root README.
