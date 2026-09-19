# Dark Software Factory

A local-LLM agentic software factory: a copy-paste bundle that drives
tickets through a canonical state machine from `needs-triage` to `done`. Six
workers (Triage, Refine, Implement, Review, Verify, Merge) propose transitions;
the `dsf` CLI Engine records them in an append-only `## Audit`; humans make the
consequential decisions at two gates.

- `CONTEXT.md` — domain glossary
- `docs/spec.md` — authoritative specification (states, transitions T01–T32, audit contract)
- `docs/adr/` — decision records (distribution, serialization, engine cut-over)

**What's a worker?** A worker is an opencode subagent the factory defines for
one step of the workflow (`agents/dsf-<role>.md`, backed by a matching
DSF-runtime skill). It is invoked by the Engine through the dispatch primitive
(`dsf dispatch` runs `opencode run --agent dsf-<role>`), does its piece of work,
and proposes a transition — it never starts a workflow or changes state on its
own. The Engine decides, records the audit event, and rewrites the ticket.

This guide walks an **adopter** through bootstrapping DSF in a new repo. Four
steps: prerequisite skills → init the factory → run the factory → human
interaction. It works AFK ("dark") between the defined gates; DSF only stops for
you when the state machine blocks on a human decision.

---

## 1. Run prerequisite skills

Before the factory will boot, the target repo must carry the matt-pocock
engineering-skill scaffolding. First copy the DSF fork of the setup skill into
the target repo, then run it there:

```sh
mkdir -p "$TARGET/.opencode/skills"
cp -r skills/setup-matt-pocock-skills "$TARGET/.opencode/skills/"
```

**`setup-matt-pocock-skills`** then configures:

- `AGENTS.md` — adds an `## Agent skills` block
- `docs/agents/issue-tracker.md` — where tickets live (default: local markdown under `.scratch/`)
- `docs/agents/triage-labels.md` — five triage-role labels mapped to DSF states
- `docs/agents/domain.md` — single-context domain-doc layout

Environment prerequisites:

- **`opencode` CLI** on `PATH` (or `OPENCODE_BIN`, or `dsf.opencodeBin` in package.json)
- **Node.js + npm** (the Engine runs on `tsx`)
- **git** (DSF requires a git-managed project)

`dsf boot-check` enforces this scaffold and refuses with a loud reason if it is
missing — `missing-scaffold` (no `## Agent skills` block) or
`tracker_unconfigured` (no `docs/agents/issue-tracker.md`). Do this step first,
then `npm install` after copying the bundle in step 2.

> DSF's own repo refuses to run the factory on itself (`self-hosting`): this
> repo develops DSF, it doesn't eat its own dogfood.

## 2. Init factory for the new repo

DSF ships as a copy-paste bundle (ADR-0001). Copy from this repo into the target
repo:

```sh
# worker prompts — the dsf dispatch primitive finds them under agents/ or .opencode/agents/
mkdir -p "$TARGET/.opencode/agents" "$TARGET/.opencode/skills"
cp -r agents/dsf-*.md "$TARGET/.opencode/agents/"

# the DSF skill bundle — the six runtime skills (triage, refine, implement, review, verify, merge) plus the vendored forks (setup-matt-pocock-skills, to-tickets)
cp -r skills/* "$TARGET/.opencode/skills/"

# the Engine CLI + runtime
cp -r bin lib "$TARGET/"
```

`package.json` needs three additions:

```jsonc
{
  "scripts": { "dsf": "tsx bin/dsf.ts" },
  "devDependencies": { "tsx": "^4.19.2", "zod": "^3.25.76" },
  "bin": { "dsf": "./bin/dsf.ts" },
  "dsf": { "opencodeBin": "" } // optional; omit to fall back to OPENCODE_BIN / PATH
}
```

Then install and verify:

```sh
npm install
npm run dsf -- boot-check
```

`boot-check` prints `{"kind":"ready"}` when the scaffold (step 1) is in place
and the repo isn't the DSF source repo. Fix any refusal it names, then continue.

## Issue tracker: how tickets flow in

DSF is tracker-agnostic in principle and **Local Markdown** in practice — the
default tracker that `setup-matt-pocock-skills` writes. `docs/agents/issue-tracker.md`
declares the kind via its `# Issue tracker: <Kind>` title; `dsf boot-check`
requires the doc and title to exist (`tracker_unconfigured` otherwise) but does
not validate the kind value.

**Local Markdown** is the only kind wired end-to-end. Tickets are markdown
files at `.scratch/<feature>/issues/<NN>-<slug>.md`, numbered from `01` — the
ticket file is the canonical surface for `Status:` and `## Audit`, and every
`dsf` verb (status, pending, dispatch, answer-gate, …) reads and writes it
directly. Nothing else consults the tracker doc at runtime.

**Intake** (ADR-0006) adopts a request *before* it enters the state machine:
`dsf intake --feature=<slug> --identity=<file>` reads the raw body, normalizes
it to `Status: needs-triage` with an empty `## Audit`, appends an
`intake normalized` audit note, then dispatches Triage. Three refusals end the
run without a transition: not a DSF ticket, already in flight, or missing the
`## Audit` heading.

**Remote trackers (GitHub / GitLab / other) are designed but deferred.** The
design keeps the remote issue read-only and mirrors state locally at
`.scratch/<feature>/mirrors/<NN>-<slug>.md`, fetched via `gh`/`glab` at intake.
That wiring isn't implemented: kind parsing is local-or-other, intake hardcodes
the local kind, and the "PRs as a request surface" config flag is inert. Remote
support lands when a real remote workflow exercises the code (Q7).

## 3. Run factory

**Features come from `/to-spec` and `/to-tickets`.** Run them as opencode skills
in the target repo. `/to-spec` writes the feature's spec at
`.scratch/<feature-slug>/spec.md`; `/to-tickets` breaks it into one vertical-slice
ticket per file at `.scratch/<feature-slug>/issues/<NN>-<slug>.md` (numbered from
`01`, blockers first). That `<feature-slug>` is the same slug you pass to
`--feature=` below — the breakdown's "Blocked by" edges order the dispatch.

Both skills ship in the DSF bundle (step 2 above), and the DSF fork of
`/to-tickets` writes each ticket with `Status: needs-triage` — the same
canonical shape (bare `Status:` + `## Audit`) intake produces, so a planned
ticket enters the exact same pipeline as a raw request: triage → refine →
gate 1. No shortcut to `ready-to-implement`, no bypassed refinement gate.

`dsf intake` is the other track: a raw, unplanned request is re-stamped
`Status: needs-triage` and runs the same triage → refine → gate-1
pipeline. Feed it the underlying request, not a `/to-tickets` file — intake
admits a fresh body, and feeding it an existing ticket would mint a duplicate
copy. Either way — a planned `/to-tickets` ticket or a raw intake — the ticket
enters at `needs-triage` and runs the full pipeline first.

**Adopt a ticket.** For a fresh feature with no `/to-tickets` breakdown yet, write
the raw request to a file and intake it — intake mints the first ticket at
`01-<slug>.md` (slug derived from the body's first `# heading`) and dispatches
Triage:

```sh
cat > /tmp/feature.md <<'EOF'
# Add a greeting endpoint

Return a canned greeting from GET /greeting.
EOF

npm run dsf -- intake --feature=hello-world --identity=/tmp/feature.md
```

**Drive the workflow.** `dsf dispatch <NN>` runs whichever worker the ticket's
current state resolves to; `dsf resume <NN>` routes to the pending worker or
prints the human-gate hint when a decision is needed:

```sh
npm run dsf -- dispatch 01 --feature=hello-world   # run the pending worker
npm run dsf -- resume 01                            # same, but knows the route
```

**Observe.** Read-only verbs (all take `--feature=<slug>`; `status`, `tickets`,
and `pending` also take `--format=json`):

| Verb | Shows |
| --- | --- |
| `dsf status` | every ticket, `Status:` + last audit timestamp |
| `dsf tickets` | every ticket path/slug + status |
| `dsf ticket <NN>` | full ticket body |
| `dsf audit <NN>` | `## Audit` history as line-delimited JSON |
| `dsf pending` | tickets blocking on a human gate |

**Happy path, one worker at a time:**

| Step | Transition | State move | Who proposes |
| --- | --- | --- | --- |
| T02 | triage accepts | `needs-triage` → `ready-to-spec` | Triage |
| T06 | spec written | `ready-to-spec` → `spec-awaiting-human` | Refine |
| **T08** | **refinement approved** | → `ready-to-implement` | **human (gate 1)** |
| T11 | code committed | → `ready-for-ci` | Implement |
| T13 | inline CI passes | → `ready-for-review` | CI |
| T18 | review approved | → `ready-for-verify` | Review |
| T20 | verification passes | → `awaiting-human-decision` | Verify |
| **T26** | **merge approved** | → `ready-to-merge` | **human (gate 2)** |
| T28 | merged | → `done` | Merge |

## 4. Human interaction

> Agents produce evidence and recommendations; humans make consequential decisions.

The two gates cannot be crossed by a worker. `dsf dispatch` at a gate state
exits with `TICKET_NOT_DISPATCHABLE` and no audit event; the only way across is
the human command `dsf answer-gate`.

**Gate 1 — refinement approval (`spec-awaiting-human`).** Approve the exact spec
version the Refine worker produced, or send it back:

```sh
npm run dsf -- answer-gate 01 --feature=hello-world \
  --decision=approve_refinement --spec-version=1.0.0 --acceptance-criteria-version=1.0.0

# alternatives: --decision=request_changes → back to ready-to-spec
#              --decision=reject         → wontfix
```

**Gate 2 — merge decision (`awaiting-human-decision`).** Ship it, or route the
ticket back:

```sh
npm run dsf -- answer-gate 01 --feature=hello-world --decision=ship

# alternatives: --decision=iterate / request_changes → ready-to-implement
#              --decision=approve_scope_change       → ready-to-spec
#              --decision=kill                       → wontfix
#              --decision=roll_back                  → ready-to-implement
```

**Find your queue.** Everything blocking on you is one command away:

```sh
npm run dsf -- pending --approvals   # refinement gate + ready-to-merge tickets
npm run dsf -- pending --questions   # awaiting-human-decision escalations
```

Other places you come back in: `needs-info` (triage/refine asked for missing
context — answer under `## Comments`) and `awaiting-human-decision` escalations
from CI, review, or verification when a security, scope, or environment concern
needs judgement. Phase 1 ships no verb that leaves `needs-info` (T05 is
Orchestrator-owned and not wired); to re-enter, re-stamp the ticket's `Status:`
line to `needs-triage` and re-run `dsf dispatch`. Every decision you make is
recorded in `## Audit` with actor, timestamp, rationale, and evidence — an
approval only ever applies to the exact spec/criteria/commit it names.