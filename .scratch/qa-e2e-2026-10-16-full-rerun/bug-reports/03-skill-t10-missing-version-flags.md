# Bug: qa-e2e-dsf skill's T10 command omits the required version flags

**Found during:** qa-e2e-dsf rerun (Phase C2, forcing T10), 2026-10-16
**Component:** `/home/jnolasco/.agents/skills/qa-e2e-dsf/SKILL.md` (Phase C2 driver command)
**Severity:** low (documentation; the engine refuses safely and says what is missing)
**Environment:** `/tmp/qa-todo-app`, `dsf answer-gate 03 --feature=todo-app --decision=reject`

## Symptom

Following the skill's Phase C2 verbatim:

```sh
dsf answer-gate <NN> --feature=<FEATURE> \
  --decision=reject  # T10 → wontfix
```

returns:

```
{"kind":"refused","refusalCode":"SPEC_VERSION_REQUIRED","message":"decision 'reject' at the spec gate requires a --spec-version (the exact spec version being decided on)"}
```

The ticket stays at `spec-awaiting-human` and T10 never fires.

## Root cause

`lib/engine/verbs/answer-gate.ts:318-335` requires `--spec-version` (and
`--acceptance-criteria-version`, line 336-346) for any decision made at the
spec gate, `reject` included. The skill documents the flags for
`approve_refinement` (T08) and `request_changes` (T09) but not for `reject`
(T10). The T27 `reject` at `awaiting-human-decision` (line 166) correctly needs
no flags, which makes the omission easy to miss.

## Impact

- The sweep cannot force T10 by following the skill. A QA run that trusts the
  skill records T10 as blocked and may under-report coverage.
- The engine itself is correct: it refuses atomically and names the missing flag.
  A refused gate does append a `buildRejectionAuditEvent` to the ticket, so the
  ticket gains an audit entry for a decision that never took effect.

## Fix

Inline: added `--spec-version=… --acceptance-criteria-version=…` to the T10
command in the skill's Phase C2 section.

## Acceptance criteria

- The T10 command in the skill passes the exact spec and acceptance-criteria
  versions being rejected.
- A fresh run of the skill's Phase C2 drives T10 without a manual flag.

## Resolution

Skill text corrected in this sweep (same file). Re-run with the flags:
`{"kind":"transition","transition_id":"T10","from_state":"spec-awaiting-human","to_state":"wontfix", …}`.
