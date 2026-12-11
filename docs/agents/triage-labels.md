# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker. In L3SF every mapping value is a Canonical ticket state from `lib/state-machine.ts` `TICKET_STATES`, so a role's string is always a state the state machine accepts exactly.

| Label in mattpocock/skills | Label in our tracker      | Meaning                                  |
| -------------------------- | ------------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`            | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`              | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-to-spec`           | Valid, in scope, and complete enough to specify |
| `ready-for-human`          | `spec-awaiting-human`     | Requires a human decision at the refinement gate |
| `wontfix`                  | `wontfix`                 | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table. The `triage` dev skill proposes exactly the L3SF Canonical states `needs-info`, `ready-to-spec`, and `wontfix` (spec § Triage Agent); the bridge rows above cover the remaining upstream roles other skills might reference. Do not conflate these mappings with the reference vocabulary below.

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

- L3SF triage proposes `needs-info`, `ready-to-spec`, `wontfix`, and `blocked` (spec § Triage Agent). `blocked` (T04) is legal (activated in `ac63f71`); current-scope triage emits only `needs-info`, `ready-to-spec`, and `wontfix`.
- `ready-to-spec` is the triage-faithful mapping for the upstream `ready-for-agent` role: both mean "a valid, in-scope request an agent can act on". The planned-ticket entry point is `needs-triage` — the vendored `/to-tickets` fork writes `Status: needs-triage`, the same initial state intake produces, so planned and raw requests run the same pipeline.
- `spec-awaiting-human` is the refinement-gate state (`ready-to-spec` → `spec-awaiting-human`, T06) and the mapping for the upstream `ready-for-human` role: the point where a human decision is required.
- `blocked` has no role counterpart.
