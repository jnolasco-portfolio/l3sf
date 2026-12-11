# Bug: AC-checklist audit note says "appendd" in append mode

**Found during:** qa-e2e-l3sf (Phase C2, live T06 re-run), 2026-10-16
**Component:** `lib/ticket-file.ts` (`regenerateAcceptanceChecklist`)
**Severity:** low (cosmetic, audit-trail text only)
**Environment:** `l3sf dispatch 01 --feature=todo-app` on `/tmp/qa-todo-app`

## Symptom

The orchestrator's post-T06 render note reads:

```
acceptance-criteria checklist appendd from spec.md (spec_version=3.0.0, acceptance_criteria_version=1.1.0, active=6, dropped=0)
```

The verb is `appendd`. The replace-mode note is correct
(`... checklist replaced from spec.md ...`), which is why the bug hides: the
first T06 render of any ticket uses replace mode, and only a *second* render on
the same ticket (append mode) shows the malformed word.

## Root cause

The note built its past tense by appending `d` to the mode literal:

```ts
reason:
  `acceptance-criteria checklist ${mode}d from spec.md ` +
```

`ChecklistRenderMode = "replace" | "append"` (`lib/ticket-file.ts:1233`).
`"replace" + "d"` is correct by luck; `"append" + "d"` is not a word.

## Impact

Audit-trail text only. No state, no parser, and no downstream consumer reads the
verb. Reported because QA output is the product of this sweep and the string
ships in every ticket's `## Audit`.

## Fix

Map both modes to their spelled-out verb.

## Acceptance criteria

- Append mode emits `acceptance-criteria checklist appended from spec.md`.
- Replace mode still emits `... replaced from spec.md`.
- Neither mode emits `appendd`.

## Resolution

Fixed in `0a48580` (`fix(ticket-file): render the AC-checklist note verb
correctly in append mode`). Pinned in
`tests/engine/ticket-file-regenerate-ac.test.ts` by anchored assertions on both
the replace-mode and append-mode `auditEvent.reason`.

## Links

- `lib/ticket-file.ts:1438-1443` (note construction), `:1233` (mode type)
- `lib/engine/verbs/dispatch.ts:808-817` (mode selection: `replace` on the first
  T06 render, `append` afterwards)
- Evidence: `/tmp/qa-todo-app/.scratch/todo-app/issues/01-us1-*.md` audit, the
  `regenerate-ac-*` note appended at 2026-10-16T22:03:34.162Z
