## Agent skills

> **Domain boundaries.** This repo carries two opencode-related configurations
> that share names but no contract. See "Domain boundaries" below.

### Domain boundaries

Two folders are easy to mix up because both hold opencode-related configuration:

- **`docs/agents/`** — config docs for the **upstream matt pocock engineering
  skills**. Not DSF code. Consumed by upstream skills like `triage` and
  `setup-matt-pocock-skills`. Holds `issue-tracker.md`, `triage-labels.md`,
  `domain.md`.
- **`agents/`** — **DSF domain**. Active high-level agent definition markdown
  files (`dsf-orchestrator.md`, `dsf-triage.md`, etc.). Each describes a role's
  purpose, key behaviors, and references its subgraph, prompt, and skill.
  These are documentation-only — the runtime agents live in `lib/`.
- **`skills/`** — **DSF domain**. The DSF runtime-and-fork bundle: the six
  runtime skills (triage, refine, implement, review, verify, merge) plus the
  vendored forks of matt-pocock skills (`setup-matt-pocock-skills`, `to-tickets`).
  `skills/setup-matt-pocock-skills/` carries the DSF fork of matt pocock's
  setup skill (5-role mapping + 13-state reference). Treat all of it as DSF
  code. (`.opencode/` at the repo root holds plugin scaffolding (`dsf-gate`); DSF skills now live in `skills/`).

**Rule of thumb:** if it's DSF-customized, it lives under `skills/` (forks) or
`agents/`/`lib/`/`bin/` (the runtime bundle). If it configures an upstream
skill this repo hasn't forked, it lives under `docs/agents/`.

Three vocabularies appear across these folders. They share names but no
contract:

1. **Upstream matt pocock `triage` roles** — `needs-triage`, `needs-info`,
   `ready-for-agent`, `ready-for-human`, `wontfix`. The strings `triage`
   writes into `**Status:**` lines. Defined in `docs/agents/triage-labels.md`.
2. **DSF triage phase states** — 5 of the 13 `TICKET_STATES` (`needs-triage`,
   `needs-info`, `ready-to-spec`, `spec-awaiting-human`, `wontfix`).
   The triage phase operates only on these. The DSF-customized fork maps
   the 5 upstream roles onto these 5 states.
3. **DSF Canonical ticket states** — 13 names in `lib/state-machine.ts`
   `TICKET_STATES`. Engine-owned; full workflow vocabulary.

Conflations to avoid:

- `ready-for-agent` and `ready-for-human` (upstream) are not DSF states. Do
  not write them as `**Status:**` values when you mean a DSF transition.
- `ready-to-implement` and `awaiting-human-decision` (DSF) are not upstream
  triage roles. Do not invent them in the upstream role vocabulary.
- The triage phase operates on 5 states, not 13. The other 8 DSF states
  are not proposed by triage.
- Both folders above have a `triage-labels.md`. They live in different
  domains and serve different purposes; do not point one at the other.

### Issue tracker

Issues live as markdown files under `.scratch/<feature>/`. See
`docs/agents/issue-tracker.md`.

### Triage labels

Five canonical role names from the upstream matt pocock `triage` skill:
`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
These are the strings written to `**Status:**` lines in
`.scratch/<feature>/issues/*.md`. See:

- `docs/agents/triage-labels.md` — the consumed upstream config (not DSF
  code)
- `skills/setup-matt-pocock-skills/triage-labels.md` — the
  DSF-customized fork (DSF domain; maps the 5 upstream roles onto the
  triage-phase state subset of `TICKET_STATES`)

Neither is DSF runtime code. DSF's Canonical ticket states (`TICKET_STATES`,
13 names in `lib/state-machine.ts`) are a separate vocabulary, owned by the
DSF Engine.

### Domain docs

Single-context layout — one `CONTEXT.md` and `docs/adr/` at the repo root.
See `docs/agents/domain.md`.