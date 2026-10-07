# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

**Integration branch:** master

`/implement` and `/close` both resolve the integration branch from this line.
It is required here: this repo has no remote, so `origin/HEAD` cannot be
resolved, and there is no `main` branch, so the `main` fallback would name a
branch that does not exist.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading
- Rejected enhancements live in an out-of-scope knowledge base at `.scratch/out-of-scope/<concept>.md` — one file per concept, written only for rejected enhancements, never for already-implemented requests
- Inspectable evidence (machine-readable snapshots referenced from a ticket — for example, the opencode skill-resolution log proving which copy of a vendored skill wins) lives at `.scratch/<feature-slug>/evidence/<ticket-id>-<descriptor>.{json,md}` and is the canonical artifact for that verification step

## Ticket front matter

Tickets carry these fields in the front matter (above the first blank line):

- `Status:` — the current `TICKET_STATES` value. The only legal value source.
- `Policy:` (optional, ADR-0025) — per-ticket automation policy. A two-line block:

  ```
  Policy:
    auto_merge: true
    auto_approve_spec: false
  ```

  Both flags are required when the block is present, and both must be
  `true` or `false`. A missing block is equivalent to both flags `false`
  (today's behavior at T08 and T26). Unknown keys fail validation.

  - `auto_merge: true` opts the ticket into skipping the `HumanApprover`
    step at T26 (`awaiting-human-decision` → `ready-to-merge`) when
    verify passes. The auto-fired transition emits a `policy: auto_merge`
    audit annotation.
  - `auto_approve_spec: true` opts the ticket into skipping the
    `HumanApprover` step at T08 (`spec-awaiting-human` →
    `ready-to-implement`) when the Refine self-assessment is clean. The
    auto-fired transition emits a `policy: auto_approve_spec` audit
    annotation.

  Set the field by hand or via the `dsf policy apply | remove | show`
  verb (ticket 04). Per-ticket only; no repo-level default.

- Other front-matter fields are owned by the engine (Phase 2): `Prior-State`,
  `Blocked-Reason`, `Blocked-At`, `Evidence-Sha`, `Evidence-Recorded-At`.
  See `lib/ticket-frontmatter.ts` for the parser.

## Branch parents

A ticket that cannot be built until another lands says so on a `**Blocked by:**`
line naming that ticket's number, e.g. `**Blocked by:** 01 — Refine writes a
spec the engine can parse back`. `None (can start immediately)` means no
parent.

The per-ticket branch `NN-<slug>` is created from the **blocking ticket's
branch** when the ticket declares a blocking edge that has not merged yet, and
from the integration branch otherwise. Branching a dependent ticket off the
integration branch leaves the work it depends on absent, so its tests do not
compile and its acceptance criteria cannot be written honestly.

A run of tickets linked by `**Blocked by:**` forms a **stack**, each branch
parented on the one before it. Merge from the bottom of the stack. Once a
blocking ticket has merged into the integration branch, later tickets branch
from the integration branch again and the stack flattens. If a ticket names a
blocking ticket whose branch does not exist locally, stop and ask rather than
falling back to the integration branch.

Each ticket records the parent it was created from in its `## Comments` line, so
the stack is reconstructible from the tickets alone.

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.
