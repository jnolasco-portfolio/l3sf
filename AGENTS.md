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
  `skills/dsf-setup-matt-pocock-skills/` carries the DSF fork of matt pocock's
  setup skill (5-role mapping + 13-state reference). Treat all of it as DSF
  code. (`.opencode/` at the repo root holds plugin scaffolding (`dsf-gate`); DSF skills now live in `skills/`).
  Note that CI runs **inline** (`lib/ci-runner.ts` + `lib/ci-classification.ts`)
  rather than via a `skills/ci/` folder, but the `dsf-ci` sub-agent is
  fully fleshed out in `agents/dsf-ci.md` (subgraph, prompt, envelope
  contract) and routed to by the orchestrator's dispatch table.

**Rule of thumb:** if it's DSF-customized, it lives under `skills/` (forks) or
`agents/`/`lib/`/`bin/` (the runtime bundle). If it configures an upstream
skill this repo hasn't forked, it lives under `docs/agents/`.

Three vocabularies appear across these folders. They share names but no
contract:

1. **Upstream matt pocock `triage` roles** — `needs-triage`, `needs-info`,
   `ready-for-agent`, `ready-for-human`, `wontfix`. The strings `triage`
   writes into `**Status:**` lines. Defined in `docs/agents/triage-labels.md`.
2. **DSF triage role-mapping surface** — the 5 `TICKET_STATES` values that
   line up with the 5 upstream roles (`needs-triage`, `needs-info`,
   `ready-to-spec`, `spec-awaiting-human`, `wontfix`). The DSF-customized
   fork in `skills/dsf-setup-matt-pocock-skills/triage-labels.md` maps each
   upstream role onto exactly one of these states. Note this is a
   *mapping surface*, not a proposal vocabulary: the `dsf-triage` sub-agent
   itself proposes only **three** states from this surface — `needs-info`
   (T01), `ready-to-spec` (T02), `wontfix` (T03). `needs-triage` is the
   entry state intake sets; `spec-awaiting-human` is the post-refinement
   gate, not a triage output.
3. **DSF Canonical ticket states** — 13 names in `lib/state-machine.ts`
   `TICKET_STATES`. Engine-owned; the full workflow vocabulary. The 13th
   state, `blocked`, is canonical but Phase-2-deferred per ADR-0005: every
   transition into it (T04, T15, T22, T30, T31, T32) is `phase1: false`,
   so Phase 1 routes the failures those transitions would have caught
   into `awaiting-human-decision` instead.

## Skills come in two flavors, named the same way

This is the single largest source of conflation in this repo. Read it
first; the bullet list below is a corollary.

- **Upstream skills** (`mattpocock/skills` v1.3) — `triage`, `implement`,
  `code-review`, `tdd`, `to-spec`, `to-tickets`, etc. Lives at
  `skills/engineering/<skill>/SKILL.md` upstream and at `.opencode/skills/`
  in this repo. Tickets are upstream-shape: `**Status:** ready-for-agent`
  (or `needs-triage`/`needs-info` for tickets not yet triaged), no
  `## Audit`, no `spec_version`, no DSF Canonical state names.
  The upstream `/implement` accepts a `ready-for-agent` ticket directly
  and emits an upstream-shaped commit.

- **DSF-runtime skills** — `triage`, `refine`, `implement`, `review`,
  `verify`, `merge`. Lives at `skills/<role>/SKILL.md` and
  `.opencode/skills/<role>/`. Operates on DSF Canonical tickets:
  `Status: <TICKET_STATES-name>`, `## Audit` heading required, every
  acceptance criterion traced to a `spec_version` and an
  `acceptance_criteria_version`, every transition gated by
  `lib/state-machine.ts`. The DSF-runtime `/implement` requires
  `ready-to-implement` and rejects anything else via the state-machine
  guard; it then emits the `ImplementAnalysis` envelope and the inline
  CI runs.

The two share names. They do not share contracts, ticket shapes, or
state machines. The skill the harness loads when you type `/implement`
(or `/triage`, or any role) depends on which set is on disk and which
the harness resolves first. **Always confirm which one is loaded before
acting on a ticket.** A `ready-for-agent` ticket is upstream-shape and
must be handled by upstream `/implement` (or re-shaped by `dsf intake`
first); a `ready-to-implement` ticket is DSF-shape and must be handled
by DSF-runtime `/implement`.

Conflations to avoid:

- `ready-for-agent` and `ready-for-human` (upstream) are not DSF states. Do
  not write them as `**Status:**` values when you mean a DSF transition.
- `ready-to-implement` and `awaiting-human-decision` (DSF) are not upstream
  triage roles. Do not invent them in the upstream role vocabulary.
- Triage proposes 3 outcomes, not 5. Of the 5 states in the role-mapping
  surface, `needs-info`, `ready-to-spec`, and `wontfix` are the only ones
  triage ever sets; `needs-triage` and `spec-awaiting-human` are not
  triage outputs.
- `blocked` is a canonical state but is unreachable in Phase 1. If you
  see it on a Phase 1 ticket, the state machine has been bypassed.
- Both folders above have a `triage-labels.md`. They live in different
  domains and serve different purposes; do not point one at the other.
- **Ticket-shape matters.** Tickets emitted by the vendored `/to-tickets`
  fork ship in the upstream shape (`**Status:** ready-for-agent`, no
  `## Audit`). They enter the DSF pipeline via `dsf intake`, which
  re-shapes them into DSF Canonical (`Status: needs-triage` + `## Audit`).
  Do not write DSF-shape tickets by hand and do not mix the two shapes
  within a single file.
- **`/triage` does not run on tickets already at `ready-for-agent`.** That
  is the upstream triage output: the ticket has been triaged. The next
  step is `/implement`, not another `/triage` pass. Running `/triage`
  against a `ready-for-agent` ticket is either a no-op or a wasteful
  re-evaluation. Conversely, do not skip `/triage` for a `needs-triage`
  ticket just because it has clear acceptance criteria — triage is the
  gate that validates agent-readiness, not a passthrough.
- **The vendored `triage` skill and the DSF-runtime `triage` skill are
  different.** The upstream `/triage` skill (mattpocock/skills upstream,
  not bundled in this repo) operates on the upstream role vocabulary.
  The DSF-runtime `/triage` skill (`skills/dsf-triage/SKILL.md`) is the
  bundled DSF implementation. The `dsf-triage` sub-agent operates on
  `TICKET_STATES` and only proposes three DSF states. They share a name
  but not a contract; do not point one at the other.
- **`/implement` exists in two implementations, named the same.** Upstream
  `/implement` accepts a `ready-for-agent` ticket and runs the upstream
  TDD loop. DSF-runtime `/implement` requires `ready-to-implement` and
  enforces the full DSF state machine, `ImplementAnalysis` envelope, and
  inline CI. Never apply one skill's expectations to a ticket in the
  other's shape. When in doubt, read `SKILL.md`'s opening paragraph
  before proceeding.

### Issue tracker

Issues live as markdown files under `.scratch/<feature>/`. See
`docs/agents/issue-tracker.md`.

### Per-ticket branch parents

The `/implement` skill creates the per-ticket branch `NN-<slug>` with a
hardcoded `git checkout -b NN-<slug> <integration-branch>`. That command is
wrong in this repo whenever the ticket declares a blocking edge. Before
branching, resolve the parent:

1. If the ticket declares `**Blocked by:**` naming `NN`, and branch `NN-<slug>`
   exists locally and is not already merged into the integration branch, branch
   off `NN-<slug>`.
2. Otherwise branch off the integration branch.

Branching a dependent ticket off the integration branch leaves the work it
depends on absent, so its tests do not compile. Not hypothetical:
`.scratch/refine-spec-sidecar/` is `01 → 02 → 03`, and ticket 02 edits a
function that exists only in ticket 01's commit.

The branch-creation rule above describes the **DSF-runtime** `/implement`.
The upstream `/implement` does not use this branch scheme at all (it
operates on worktrees the harness manages). Confirm which `/implement`
is loaded before applying any branch-creation rule.

Full policy — stacking, merge order, and the record kept in `## Comments` — is
in `docs/agents/issue-tracker.md` § Branch parents.

### Triage labels

Five canonical role names from the upstream matt pocock `triage` skill:
`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
These are the strings written to `**Status:**` lines in
`.scratch/<feature>/issues/*.md`. See:

- `docs/agents/triage-labels.md` — the consumed upstream config (not DSF
  code)
- `skills/dsf-setup-matt-pocock-skills/triage-labels.md` — the
  DSF-customized fork (DSF domain; maps the 5 upstream roles onto the
  triage-phase state subset of `TICKET_STATES`)

Neither is DSF runtime code. DSF's Canonical ticket states (`TICKET_STATES`,
13 names in `lib/state-machine.ts`) are a separate vocabulary, owned by the
DSF Engine.

### Domain docs

Single-context layout — one `GLOSSARY.md` and `docs/adr/` at the repo root.
See `docs/agents/domain.md`.

## Development flow

**Skill discovery from this checkout.** `<DSF_HOME>/.opencode/skills` is
a symlink to `<DSF_HOME>/skills/`. When cwd is inside `<DSF_HOME>`,
opencode's project-level walk finds that symlink and registers all 15
skills. From a target repo the walk finds nothing; the runtime verbs
`dsf tui` and `dsf setup` cover that case by writing
`<DSF_HOME>/.opencode/opencode.json` with a `skills:
["<DSF_HOME>/skills"]` array before the spawn — opencode reads the
file whenever it scans the harness's config dir, which it does because
`OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` is set on the subprocess
env (see `lib/engine/verbs/tui.ts` and `lib/engine/verbs/setup.ts`).
The dev-only symlink above is irrelevant to end users running
`dsf tui` against a target repo.

**Skill discovery in a target repo.** `dsf tui` and `dsf setup` also
write `<target>/.opencode/opencode.json` (helper:
`ensureTargetSkillRegistration` in `lib/engine/verbs/opencode-skill-config.ts`)
so the long-running opencode service picks up DSF skills via its
cwd-relative config walk — `OPENCODE_CONFIG_DIR` on the spawn env
configures the child but not the daemon, so the per-target file is
what makes the service aware. `dsf setup` additionally appends
`/.opencode/opencode.json  # DSF runtime artifact; machine-specific path`
to the target's `.gitignore` because the file's content includes the
absolute `$DSF_HOME` path. `dsf tui` does not touch `.gitignore`
(it doesn't know whether the target ever intends to commit). The
helper is idempotent and merges into any existing
`<target>/.opencode/opencode.json` (preserves `mcp`, `model`,
`provider`, etc., updates only `skills`).

DSF development — work on this repo's own DSF code — splits into two
scopes:

- **Light scope** (direct commits allowed): `skills/`, `agents/`,
  `.opencode/plugins/`, `docs/agents/`, `docs/adr/`, and `GLOSSARY.md`.
  Each commit's message names the change; vendored skills ship a
  `Provenance:` block in their `SKILL.md`.
- **Heavy scope** (state-machine required): `lib/`, `bin/`,
  `lib/engine/langgraph/prompts/`, `lib/engine/langgraph/subgraphs/`,
  and the seam services. Work goes through the upstream matt-pocock
  engineering skills: `/to-tickets` publishes tickets (upstream shape:
  `Status: ready-for-agent` + `## Audit`, per
  `skills/dsf-to-tickets/SKILL.md`); `/triage`, `/implement`, `/review`,
  `/verify` dispatch them through the upstream five-role state machine
  (`needs-triage` → `ready-for-agent` → `done`).

The split was introduced after the `dsf-` prefix disambiguation
resolved the upstream/DSF skill-name collision: light-scope work is
the kind the TUI flows through (vendored skills, glossary, ADRs,
per-skill docs) and is well-bounded; heavy-scope work touches the
Engine runtime, where a regression is high-cost and the state-machine
gates earn their overhead.

Every skill under `skills/` is **target-repo work** — code that DSF
ships to drive target repos through the state machine. The DSF-runtime
skills (`skills/dsf-triage/`, `skills/dsf-refine/`, `skills/dsf-implement/`,
`skills/dsf-review/`, `skills/dsf-verify/`, `skills/dsf-merge/`) are procedural
depth for the Engine's Sub-agents. The vendored forks
(`skills/dsf-setup-matt-pocock-skills/`, `skills/dsf-to-tickets/`,
`skills/dsf-caveman-commit/`, plus the new `dsf-to-spec`, `dsf-grilling`,
`dsf-domain-modeling`, `dsf-grill-with-docs` from the 2026-10-01 bundle)
shape the target-repo experience. None of them is a tool for developing DSF
itself; they are developed with the upstream skills or via direct
commits (light scope), not by loading them.

When adding a new vendored upstream skill to `skills/` (light scope),
the vendoring is itself DSF-internal work — the new skill ships to
target repos, but the act of vendoring it is a code change to
`skills/` in this repo and follows the direct-commit pattern.

DSF's `dsf` verb surface is the **runtime that drives target repos**.
It is not how DSF itself is developed, regardless of scope. Loading a
DSF-runtime skill or running a `dsf <verb>` to author or implement a
ticket on this repo is a category error — Engine-on-Engine is
forbidden.

For light-scope work: direct commits with descriptive messages and
a `Provenance:` block (where applicable) replace the ticket trail.
For heavy-scope work: tickets are still authored by `/to-tickets`
and dispatched through the upstream state machine.