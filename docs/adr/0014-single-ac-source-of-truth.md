---
status: accepted
---

# Single AC source of truth: spec.md is canonical, body checklist is a render

`spec.md ## Testable Acceptance Criteria` is the **canonical** acceptance-criteria
list. The ticket body's `- [ ]` checklist is a **render**, not a separate source.
The Engine regenerates the render on T06 (replace) and T09 (append) via
`regenerateAcceptanceChecklist` in `lib/ticket-file.ts`. Per-AC provenance lives
inline in spec.md as `_(lifted)_` / `_(refined)_` / `_(appended)_` / `_(dropped)_`
markers; the body checklist strips them. Refine's role is Position D: lift
verbatim by default, tighten wording when the source is ambiguous, flag missing
coverage in `open_questions` (never add ACs directly), drop an AC only on T09
with a `## Source notes` entry.

## Context

Before this ADR, the acceptance-criteria list lived in three places:

1. The ticket body's `- [ ]` checklist at the top of the file.
2. The `## L3SF Supplement` `### Acceptance Criteria` block in the ticket body.
3. `spec.md ## Testable Acceptance Criteria`.

ADR-0013 closed (2) → (3) with a structural lift, but the body checklist (1)
remained a separate source. Two surfaces, one truth. Drift was possible
whenever refine tightened wording or appended a new AC at T09 — the body
checklist did not pick up the change.

A second issue: refine's role on the AC axis was ambiguous. The skill said
"verify testability" and moved non-testable ACs to `open_questions`, but
nothing said whether refine could tighten wording or flag missing coverage.
The result was that refine either acted as a pure relay (inheriting the
conversation's sloppiness) or quietly invented ACs (fabrication risk).

## Decision

### Canonical source: spec.md

`spec.md ## Testable Acceptance Criteria` is the durable form. Implement reads
it. Review reads it. Verify exercises it. `acceptance_criteria_version` in
spec.md frontmatter is the AC version.

### Body checklist: a render, not a source

The ticket body's `- [ ]` checklist at the top of the file is a render of
spec.md's active AC list. The Engine regenerates it on two transitions:

| Transition | Mode | What changes |
|---|---|---|
| T06 (refine writes spec.md) | `replace` | Body checklist is replaced with spec.md's full active list. Dropped items go to a `### Dropped` subsection. |
| T09 (refine revises spec.md) | `append` | Items in spec.md that are not already in the body are appended. Existing items (including `- [x]` marks from the implementer) are preserved. |
| T08, T10, T11, T12, T13+ | no change | The body checklist is a render, owned by the Engine only on the two transitions above. The implementer is free to mark items `- [x]`; the marks survive T09. |

The render is implemented in `lib/ticket-file.ts`:

- `parseAcceptanceCriteriaFromSpec(specContent)` — reads the `## Testable Acceptance Criteria` section, splits active vs dropped, captures each AC's inline marker.
- `renderAcceptanceChecklist({ specActive, specDropped, existingBody, mode })` — pure function. Returns the new active `- [ ]` lines and the dropped subsection lines.
- `computeAcceptanceChecklistUpdate({ ticket, specContent, mode, operationId, transitionId })` — pure compute. Returns the new body and audit event without I/O; used by the dispatch verb inside its per-ticket lock so the decision procedure and the final `writeTicketAtomically` see the post-render body in a single write.
- `regenerateAcceptanceChecklist({ ticketPath, specPath, mode, operationId, transitionId })` — I/O wrapper. Reads ticket + spec, calls the pure compute, writes the ticket, appends a `note` audit event naming the spec_version + acceptance_criteria_version.

The dispatch verb (`lib/engine/verbs/dispatch.ts`, `dispatchUnderLock`) calls the pure compute after `hydrateSpecArtifacts` writes spec.md to disk, before `decide()`. The mode is `replace` for the first T06 (no prior render event in the audit log) and `append` for any subsequent T06 (re-dispatch after a T09 request_changes round). If spec.md is not on disk (replay-cassette mode where the artifact is canonical-only with no inline content), the render is skipped and the transition proceeds without a body-checklist update. Render failures refuse the transition via a `rejection` audit event naming the failure reason.

### Per-AC provenance markers (Position D)

Each AC in spec.md carries one of four inline markers:

```
- [ ] Given X, when Y, then Z _(lifted)_
- [ ] Given A, when B, then C _(refined)_
- [ ] Given D, when E, then F _(appended)_
- [ ] Given G, when H, then I _(dropped)_
```

The marker is `_(<tag>)_` at the end of the line. The pattern is
`ACCEPTANCE_CRITERION_MARKER_PATTERN` in `lib/refine-analysis.ts`. The body
checklist render strips markers; spec.md and `## Source notes` keep them.

Marker meanings:

- `lifted` — verbatim from the `## L3SF Supplement` `### Acceptance Criteria` block.
- `refined` — refine tightened wording. The original lives in `## Source notes`.
- `appended` — added by the human during a T09 request_changes round.
- `dropped` — moved to the body checklist's `### Dropped` subsection. The
  original wording stays in spec.md with the marker; a one-line note in
  `## Source notes` records the drop.

Refine may mark an AC `refined` or `dropped` at any time it writes spec.md
(T06 or T09). Refine never marks an AC `appended` — that is a human action
during a T09 request_changes round, recorded in the audit trail.

### Refine's role: Position D

Refine is a quality gate, not a courier:

- **Lift verbatim by default.** A clear, testable AC from the supplement is
  copied as-is and marked `_(lifted)_`.
- **Tighten wording when needed.** When the source is ambiguous, contains
  a typo, or breaks the Given/When/Then shape, rewrite. Mark `_(refined)_`
  and preserve the original verbatim in `## Source notes`.
- **Flag missing coverage in `open_questions`.** When the conversation
  produced no AC for an edge case the spec obviously needs, write the
  question into `open_questions` and let the human gate decide. **Refine
  never adds ACs directly to `## Testable Acceptance Criteria`.**
- **Drop an AC only on T09.** Dropping an AC the supplement produced is
  allowed during a request_changes round (T09). Mark `_(dropped)_` and
  note the drop in `## Source notes`. Dropped ACs render to the body
  checklist's `### Dropped` subsection; the implementer's checked marks
  on a dropped item survive the render so in-flight work is not lost.

### Audit trail

The Engine writes one `note` audit event per render (per T06 or T09):

```json
{
  "event_type": "note",
  "transition_id": "T06",
  "actor_type": "orchestrator",
  "actor_id": "l3sf-orchestrator",
  "reason": "acceptance-criteria checklist replaced from spec.md (spec_version=1.0.0, acceptance_criteria_version=1.0.0, active=3, dropped=1)"
}
```

Per-AC refinement events live in the spec's `## Source notes` appendix
(not in the audit log directly), since the appendix is the human-readable
provenance surface and the audit log is the engine-state surface.

## Consequences

- **Single source of truth.** spec.md is the canonical AC list; the body
  checklist is a deterministic render. Drift between source and contract
  is impossible by construction.
- **Implementer's marks survive revisions.** A `- [x]` mark on the body
  checklist is preserved through T09 (append mode skips items already in
  the body). The implementer does not lose state on a spec revision.
- **Refine is a quality gate, not a courier.** The conversation's sloppiness
  is caught at T06, not at implementation. Missing coverage surfaces in
  `open_questions` and the human gate decides.
- **Audit trail per render.** Each T06 / T09 transition produces one
  `note` audit event naming the spec version, the AC version, and the
  active / dropped counts. Per-AC refinement events live in `## Source notes`.
- **Two ACs in three places is now impossible.** The supplement's
  `### Acceptance Criteria` block is consumed by the lift (ADR-0013). The
  body checklist is a render. spec.md is the canonical form. One source.

## Considered alternatives

- **Status quo (AC list in three places, no render).** Rejected: drift
  risk, no provenance, refine has no role.
- **Render on every state transition.** Rejected: the implementer's
  `- [x]` marks would be wiped on T11 / T13 / T18. The render is
  triggered only on T06 (replace) and T09 (append) for this reason.
- **Render the body checklist from a separate "checked state" file.**
  Rejected: introduces a new persistence surface and a new sync
  problem. The body checklist is the checked state; the render is a
  one-way projection from spec.md.
- **Refine never edits, only lifts (Position A).** Rejected: misses
  the value-add on wording. The conversation's sloppiness is inherited.
- **Refine edits and adds (Position C, full authority).** Rejected:
  highest fabrication risk. Refine should not invent ACs; the human
  gate decides.
- **Position D (this ADR).** Chosen: refine tightens wording, flags
  missing coverage in `open_questions`, and the human gate is the
  final word.

## Out of scope / Future

- **Soften the lift (ADR-0013 follow-up).** When the G1 lift
  relaxes from structural to consultative, the body-checklist render
  adapts: if spec.md has no `## Testable Acceptance Criteria`
  section (because the conversation didn't produce ACs and refine
  didn't add any), the body checklist is empty, and the
  `needs-info` refusal does not fire from this check alone. The
  AC source of truth is still spec.md; the consultative variant
  just allows spec.md to be empty.

## Supersedes

None. Builds on ADR-0013 (the to-spec → refine lift).
