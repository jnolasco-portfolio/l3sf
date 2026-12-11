---
status: accepted
---

# Versioned changelog in spec.md

`spec.md ## Changelog` records per-version changes. Each `spec_version` bump
writes one entry; entries are appended in descending date order (newest first).
The changelog makes version approvals auditable — a reviewer can read the
changelog and see what changed between versions without diffing files.

## Context

Before this ADR, `spec_version` and `acceptance_criteria_version` bumped on
changes, but the history was invisible. The audit log recorded the transition
event (T06/T09), but not *what* changed in the spec. A human approving a
spec at version 1.1.0 could not tell from the audit log alone what was
different from 1.0.0.

Two design options existed:
- **Inline `## Changelog` section in spec.md** — one file, easy to grep, no
  new persistence surface
- **Per-version diff artifacts under `.scratch/<feature>/spec.d/`** — structured
  diffs, machine-comparable, extra directory

ADR-0014 already chose "one file" for the spec.md format; keeping changelog
inline follows the same principle.

## Decision

Append a changelog entry to `spec.md ## Changelog` whenever refine writes
the file. The entry records:
- `spec_version` and `acceptance_criteria_version` at the time of writing
- `date` (ISO 8601)
- `summary` — one-line description of the change
- `affected_sections` — which of the 15 sections changed (empty if none)
- `trigger` — what event caused the revision (`T06 initial spec`,
  `T09 request_changes`, `T08 approved`)

Entries are stored in descending date order. `appendChangelogEntry` in
`lib/refine-spec.ts` handles the insertion logic.

## Behavior

**First T06 writes an entry even if spec.md is empty.** The entry anchors the
version history at `spec_version: "1.0.0"`.

**Subsequent revisions append new entries.** `appendChangelogEntry` prepends
the new entry to the existing changelog section, so the file always has
newest-first order.

**Version rules:**
- Bump `spec_version` when substantive content changes (new sections, rewritten
  requirements, etc.)
- Bump `acceptance_criteria_version` when the AC list changes (new ACs, wording
  tightened, ACs dropped)
- Both versions are independent; either or both may bump

**Human approval (T08) does not write a changelog entry.** The spec is already
written; the approval just advances state. Only refine writes changelog entries.

## Implementation surface

| File | Change |
|---|---|
| `lib/refine-analysis.ts` | `ChangelogEntry` interface; `CHANGELOG_HEADING`, `CHANGELOG_ENTRY_PATTERN`, `CHANGELOG_FIELD_PATTERN` constants |
| `lib/refine-spec.ts` | `parseChangelog(content)` — reads entries from spec.md; `appendChangelogEntry(args)` — writes a new entry to spec.md |
| `skills/l3sf-refine/SKILL.md` | Step 6: write changelog entry after writing spec.md |
| `skills/l3sf-to-spec/SKILL.md` | Note: changelog is written by refine, not to-spec |
| `skills/l3sf-to-tickets/SKILL.md` | Same note |
| `docs/adr/0013-spec-ticket-chain-coherence.md` | Update §Future — mark G3 as landed |
| `tests/refine-spec.test.ts` | Tests for `parseChangelog` and `appendChangelogEntry` |

## Consequences

- **Audit trail is inline with the spec.** Reviewers read spec.md and see the
  version history. No separate artifact directory.
- **Changelog is append-only.** Entries are never edited; the file grows as the
  spec evolves. This is intentional — the history is the source of truth.
- **Parse error tolerance.** `parseChangelog` skips malformed entries rather
  than refusing the spec. A broken changelog entry doesn't block refinement.
- **Refine owns the changelog.** `l3sf-to-spec` and `l3sf-to-tickets` do not
  write entries; they produce tickets, not specs. Refine writes spec.md and
  the changelog in the same pass.

## Considered alternatives

- **Separate changelog file.** Rejected: two files to keep in sync. Spec.md is
  the durable form; the changelog belongs there.
- **Per-version diff artifacts.** Rejected: adds a directory to manage. The
  inline changelog is sufficient for human review.
- **Changelog in audit log only.** Rejected: the audit log records transitions,
  not content changes. The changelog is spec-specific.
- **No changelog (status quo).** Rejected: version approvals are opaque. A
  reviewer cannot tell what changed between versions.

## Out of scope / Future

- **`l3sf spec-diff` CLI command.** A command that diffs two spec versions could
  read the changelog and compute the diff. Not built yet.
- **Machine-comparable diff format.** The current format is human-readable. A
  machine-readable variant (JSON) could be added later.
- **Changelog compression.** Old entries could be compressed into a summary
  after N versions. Not needed yet.

## Supersedes

None. Builds on ADR-0013 (the to-spec → refine lift) and ADR-0014 (single AC
source of truth).
