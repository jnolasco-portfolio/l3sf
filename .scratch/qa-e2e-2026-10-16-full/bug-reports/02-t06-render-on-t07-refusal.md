# Bug: T06 artifact renderers run on T07 refine refusals

**Found during:** qa-e2e-l3sf (Phase C2/D), 2026-10-16
**Component:** `lib/engine/verbs/dispatch.ts` (`dispatchUnderLock`, refine-envelope block ~line 797)
**Severity:** low
**Environment:** engine dispatch on `/tmp/qa-todo-app`, ticket had a durable `.scratch/todo-app/spec.md`

## Symptom

When a refine dispatch returns the T07 refusal outcome (`ready-to-spec` →
`needs-info`), the ticket audit still gains two `note` events stamped
`transition_id: "T06"`, and the ticket body's `- [ ]` acceptance checklist is
rewritten from the on-disk `spec.md`:

```
T07 | ...skill_run('l3sf-research') returned 'skill l3sf-research execute is not wired yet'...
T06 | acceptance-criteria checklist replaced from spec.md (spec_version=1.0.1, ..., active=6, dropped=0)
T06 | research provenance re-rendered from spec.md changelog (provenance=context7=1 queries, web_search=0 queries, anchors=3)
```

Reproduced on ticket 06 (research-stub refusal) and ticket 16 (source-absent
refusal).

## Root cause

The refine-envelope block runs whenever `envelope.kind === "refine"`
(`dispatch.ts:797`). Both the T06 success envelope and the T07 refusal envelope
use `kind: "refine"` (the flat arm schema requires `refine_analysis` on both).
The block then renders the AC checklist + research provenance from
`spec.md` at `envelope.refine_analysis.spec_path` whenever that file exists. On a
T07 refusal where a durable `spec.md` is already on disk (e.g. authored by the
ADR-0028 bridge, or a prior T06), the file exists and the render fires.

## Impact

- Audit log records `transition_id: T06` notes for an outcome that is T07; a
  reader reconstructing the ticket history sees a T06 that never happened.
- The ticket body is mutated on a refusal path. Content-wise the re-render is
  idempotent when the ticket already reflects the spec, so the practical damage
  is limited to the misleading audit labeling.

## Fix options

- Gate the render block on the decision actually resolving to T06; or
- When the envelope proposes `needs-info`, skip the render (and do not emit
  `transition_id: T06` notes).

## Acceptance criteria

- A T07 refine refusal produces no `acceptance-criteria checklist` /
  `research provenance` `note` events and leaves the ticket body's checklist
  untouched.
- T06 (success and fast-forward) still renders the checklist and provenance.

## Links

- `lib/engine/verbs/dispatch.ts:794-860`
- `.scratch/qa-e2e-2026-10-16-full/bug-reports/01-l3sf-research-executor-not-wired.md` (trigger)

## Resolution

Partially fixed in `5e14cc6` (`fix(engine): count T06 transitions, not render
notes, for the refine round`). That commit fixes the functional consequence:
`t06RoundCount()` requires `event_type === "transition"`, so render notes no
longer inflate the refine round and no longer suppress the ADR-0020 T06
fast-forward. Pinned by the `T06(ff-notes)` matrix row.

**Residual (accepted, not changed):** the render blocks themselves still run on
a T07 refusal (`lib/engine/verbs/dispatch.ts:877+` sits outside the
`proposed_state === "spec-awaiting-human"` guard at line 840). A refusal with a
durable `spec.md` therefore still rewrites the ticket's body checklist from
that spec and still appends the two `transition_id: "T06"` note events. The
effect is now cosmetic (audit noise for a transition that did not occur plus a
stale checklist on a `needs-info` ticket), not functional. Gating the renders
would change behaviour for the T09-re-dispatch path and needs its own
acceptance criteria; left as a follow-up rather than widened into this sweep.
