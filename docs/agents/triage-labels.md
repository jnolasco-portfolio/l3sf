# Triage Labels

The five canonical role names that matt pocock's `triage` skill uses to label a
tracked issue. A role is the string written to a `**Status:**` line near the
top of a file under `.scratch/<feature>/issues/`. The reference for this
vocabulary in this repo lives at `docs/agents/triage-labels.md`; the upstream
skill that ships these defaults is at
`.opencode/skills/setup-matt-pocock-skills/`.

| Role              | Meaning                                  |
| ----------------- | ---------------------------------------- |
| `needs-triage`    | Maintainer needs to evaluate this issue  |
| `needs-info`      | Waiting on reporter for more information |
| `ready-for-agent` | Fully specified, ready for an AFK agent  |
| `ready-for-human` | Requires human implementation            |
| `wontfix`         | Will not be actioned                     |

This file is a config doc for the upstream matt pocock `triage` skill against
this repo. It is **not** DSF code. DSF's canonical state machine
(`lib/state-machine.ts` `TICKET_STATES`) is a separate vocabulary, owned by the
Orchestrator, and shares no contract with these triage labels.