# Dark Software Factory

A local-LLM agentic software factory: a single-install Harness that drives
tickets through a canonical state machine from `needs-triage` to `done`.
Six Workers (Triage, Refine, Implement, Review, Verify, Merge) propose
transitions; the `dsf` CLI Engine records them in an append-only
`## Audit`; humans make the consequential decisions at two gates.

- `CONTEXT.md` — domain glossary
- `docs/spec.md` — authoritative specification (v0.4; states, transitions T01–T32, audit contract). The engine-inversion spec is preserved at `.scratch/engine-inversion/spec.md` for historical reference.
- `docs/adr/0009-single-install-harness.md` — the single-install distribution decision
- `docs/adr/0011-vercel-langgraph-dispatch.md` — in-process dispatch (LangGraph subgraphs; no worker runtime)

**What's a Worker?** A Worker is one of the workflow roles (Triage, Refine,
Implement, Review, Verify, Merge, CI) running **in-process as a LangGraph
subgraph** under the Engine. `dsf dispatch <NN>` routes the ticket's current
state to the role's subgraph, which drives the LLM, does its piece of work,
and proposes a transition in a typed Dispatch Envelope — it never starts a
workflow or changes state on its own. The Engine decides, records the audit
event, and rewrites the ticket.

**What about OpenCode?** OpenCode is the human's CLI/IDE of choice for
driving the factory (`dsf tui` launches it for the operator, and its plugin
enforces the per-role permission tables). It plays **no role in the workflow
runtime**: every role runs inside the Engine through the Vercel AI SDK
(ADR-0011).

This guide walks an **adopter** through bootstrapping the Harness on a
machine and driving a Target repo. Three steps: install the Harness →
scaffold + drive the Target → human interaction. It works AFK ("dark")
between the defined gates; DSF only stops for you when the state machine
blocks on a human decision.

---

## Recent changes

- **v0.4 spec consolidation (2026-09-24).** `docs/spec.md` now reflects the
  in-process LangGraph subgraph dispatch (ADR-0011) end to end; the
  `.scratch/engine-inversion/spec.md` is preserved as historical reference
  for the 7 closed issues + ADR-0007/0008.
- **Skill directory cleanup.** The stale `.opencode/skills/` source tree
  has been removed; runtime skills live at `skills/<role>/` and are the
  only location imported from `lib/`, `tests/`, and `bin/`.

---

## 1. Install the Harness (one time per machine)

```sh
git clone https://github.com/anomalyco/dark-factory.git
cd dark-factory
npm install
```

The Engine ships the CLI, the seven bundled role prompts, the LangGraph
subgraphs, the seam services, the DSF-runtime skills (`skills/<role>/`:
`triage`, `refine`, `implement`, `review`, `verify`, `merge`, plus the
vendored forks `setup-matt-pocock-skills/` and `to-tickets/`), and the
`dsf tui` support — everything DSF needs. The clone directory is
`DSF_HOME`; the Engine resolves it from `bin/dsf.ts`'s `import.meta.url`
at startup.

Expose `dsf` on `PATH` (optional):

```sh
npm link    # or `npm install -g .` from the Engine directory
```

Environment prerequisites:

- **Node.js + npm** (the Engine runs on `tsx`)
- **git** (DSF requires a git-managed Target)
- **opencode CLI** only if you will drive the human-facing `dsf tui`
  (the workflow runtime does not use it — ADR-0011)

Verify the install:

```sh
dsf boot-check --repo=/path/to/dark-factory
# {"kind":"ready"}
```

The Harness dogfoods against its own source repo (`--repo=<DSF_HOME>`
succeeds at boot-check; the previous `self-hosting` refusal is gone).

## 2. Drive a Target repo

```sh
cd /path/to/target-repo
dsf tui --scaffold           # writes the per-target docs surface (idempotent)
dsf run --prompt="..." --feature=hello-world --repo=$PWD
```

Two commands. `dsf tui --scaffold` writes the per-target docs surface
(`AGENTS.md` with the `## Agent skills` block, `docs/agents/{issue-tracker,triage-labels,domain}.md`)
into the Target — and never copies DSF's `bin/`, `lib/`, `skills/`, or
`prompts/`. `dsf run --prompt` intakes the prompt as a new ticket,
dispatches Triage, then Refine, and lands at `spec-awaiting-human` (the
first human gate). From there humans drive `dsf answer-gate` and the
remaining workers via `dsf resume`.

`dsf run --prompt=-` reads the prompt from stdin (`echo "..." | dsf run --prompt=-`).

### Issue tracker: how tickets flow in

DSF is tracker-agnostic in principle and **Local Markdown** in practice
— the default tracker that `dsf scaffold` writes into
`docs/agents/issue-tracker.md`. Tickets are markdown files at
`.scratch/<feature>/issues/<NN>-<slug>.md`, numbered from `01` — the
ticket file is the canonical surface for `Status:` and `## Audit`, and
every `dsf` verb (status, pending, dispatch, answer-gate, …) reads and
writes it directly.

**Intake** (ADR-0006) adopts a request *before* it enters the state
machine: `dsf intake --feature=<slug> --identity=<file>` reads the raw
body, normalizes it to `Status: needs-triage` with an empty `## Audit`,
appends an `intake normalized` audit note, then dispatches Triage.

## 3. Run the factory

**Features come from `/to-spec` and `/to-tickets`.** Run them in the Target
repo through your coding CLI (the human-facing `dsf tui` launches one).
`/to-spec` writes the feature's spec at
`.scratch/<feature-slug>/spec.md`; `/to-tickets` breaks it into one
vertical-slice ticket per file at
`.scratch/<feature-slug>/issues/<NN>-<slug>.md` (numbered from `01`,
blockers first). Both skills ship in the Harness (`skills/setup-matt-pocock-skills/`,
`skills/to-tickets/`); the DSF fork of `/to-tickets` writes each ticket
with `Status: needs-triage`, the same initial state `dsf intake`
produces, so planned and raw requests run the same pipeline.

**Adopt a ticket.** For a fresh feature with no `/to-tickets` breakdown
yet, write the raw request to a file and intake it:

```sh
cat > /tmp/feature.md <<'EOF'
# Add a greeting endpoint

Return a canned greeting from GET /greeting.
EOF

dsf intake --feature=hello-world --identity=/tmp/feature.md
```

Or use the one-shot:

```sh
dsf run --prompt="Add a greeting endpoint that returns a canned hello-world JSON." \
        --feature=hello-world --repo=$PWD
```

**Drive the workflow.** `dsf dispatch <NN>` runs whichever worker the
ticket's current state resolves to; `dsf resume <NN>` routes to the
pending worker or prints the human-gate hint when a decision is needed:

```sh
dsf dispatch 01 --feature=hello-world   # run the pending worker
dsf resume 01                            # same, but knows the route
```

**Observe.** Read-only verbs (all take `--feature=<slug>`; `status`,
`tickets`, and `pending` also take `--format=json`):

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

The two gates cannot be crossed by a worker. `dsf dispatch` at a gate
state exits with `TICKET_NOT_DISPATCHABLE` and no audit event; the only
way across is the human command `dsf answer-gate`.

**Gate 1 — refinement approval (`spec-awaiting-human`).** Approve the
exact spec version the Refine worker produced, or send it back:

```sh
dsf answer-gate 01 --feature=hello-world \
  --decision=approve_refinement --spec-version=1.0.0 --acceptance-criteria-version=1.0.0

# alternatives: --decision=request_changes → back to ready-to-spec
#              --decision=reject         → wontfix
```

**Gate 2 — merge decision (`awaiting-human-decision`).** Ship it, or
route the ticket back:

```sh
dsf answer-gate 01 --feature=hello-world --decision=ship

# alternatives: --decision=iterate / request_changes → ready-to-implement
#              --decision=approve_scope_change       → ready-to-spec
#              --decision=kill                       → wontfix
#              --decision=roll_back                  → ready-to-implement
```

**Find your queue.** Everything blocking on you is one command away:

```sh
dsf pending --approvals   # refinement gate + ready-to-merge tickets
dsf pending --questions   # awaiting-human-decision escalations
```

Other places you come back in: `needs-info` (triage/refine asked for
missing context — answer under `## Comments`) and `awaiting-human-decision`
escalations from CI, review, or verification when a security, scope, or
environment concern needs judgement. Phase 1 ships no verb that leaves
`needs-info`; to re-enter, re-stamp the ticket's `Status:` line to
`needs-triage` and re-run `dsf dispatch`. Every decision you make is
recorded in `## Audit` with actor, timestamp, rationale, and evidence —
an approval only ever applies to the exact spec/criteria/commit it names.

## Migration from ADR-0001 (per-project copy-paste)

Existing adopters that copied the bundle under ADR-0001 can switch to
the Harness by deleting the DSF-implementation files the Target
currently carries:

```sh
cd /path/to/target
rm -rf bin/ lib/
rm -rf .opencode/agents/dsf-*.md .opencode/skills/triage .opencode/skills/refine \
       .opencode/skills/implement .opencode/skills/review .opencode/skills/verify \
       .opencode/skills/merge
# Remove the DSF keys from package.json (the `dsf` field, the `dsf` bin entry, and
# the dsf/tsx/zod devDependencies — keep your own tsx/zod if you depend on them).
```

Then:

```sh
dsf tui --scaffold --repo=$PWD     # writes the new per-target docs surface
dsf run --prompt="..." --feature=hello-world --repo=$PWD   # resume as normal
```

The Target now carries only the per-target docs surface (`AGENTS.md`,
`docs/agents/*.md`). The Engine ships the skills, the bundled role prompts,
the LangGraph subgraphs, and the seam services; the Target carries nothing
DSF-specific beyond the Scaffold.
