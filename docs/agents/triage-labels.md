# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker. In DSF every mapping value is a Canonical ticket state from `lib/state-machine.ts` `TICKET_STATES`, so a role's string is always a state the state machine accepts exactly.

| Label in mattpocock/skills | Label in our tracker      | Meaning                                  |
| -------------------------- | ------------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`            | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`              | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-to-implement`      | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `awaiting-human-decision` | Requires human implementation            |
| `wontfix`                  | `wontfix`                 | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table. These are the one-string-per-role contract the `triage` dev skill applies to an issue; do not conflate them with the reference vocabulary below.

## Full canonical vocabulary (reference, not role translations)

The complete 13-state canonical ticket vocabulary, listed so no state is lost. These states are **not** role→label translations and are never applied as triage labels:

- `needs-triage`
- `needs-info`
- `ready-to-spec`
- `spec-awaiting-human`
- `ready-to-implement`
- `ready-for-ci`
- `ready-for-review`
- `ready-for-verify`
- `awaiting-human-decision`
- `ready-to-merge`
- `done`
- `blocked`
- `wontfix`

Notes:

- DSF triage proposes `needs-info`, `ready-to-spec`, `wontfix`, and `blocked` (spec § Triage Agent). `blocked` (T04) is deferred to Phase 2 (ADR-0005), so Phase 1 triage emits only `needs-info`, `ready-to-spec`, and `wontfix`.
- `spec-awaiting-human` is the refinement-gate subset of `ready-for-human`.
- `blocked` has no role counterpart.