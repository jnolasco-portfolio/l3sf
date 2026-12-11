<div align="center">

# Local LLM Software Factory

**A gated, auditable state machine that drives coding agents from ticket to merge — on your own model.**

[![CI](https://github.com/jnolasco-portfolio/l3sf/actions/workflows/ci.yml/badge.svg)](https://github.com/jnolasco-portfolio/l3sf/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node-24-339933?logo=node.js&logoColor=white)](#quick-start)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![LangGraph](https://img.shields.io/badge/LangGraph-1.x-1C3C3C)](https://langchain-ai.github.io/langgraph/)
[![SQLite](https://img.shields.io/badge/SQLite-checkpoints-003B57?logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Demo](#demo) ·
[At a glance](#at-a-glance) ·
[How it works](#how-it-works) ·
[Life of a ticket](#life-of-a-ticket) ·
[The two gates](#the-two-gates) ·
[Audit](#the-audit-is-the-artifact) ·
[Decisions](#engineering-decisions) ·
[Quick start](#quick-start) ·
[CLI](#cli) ·
[Docs](#documentation-map)

</div>

---

> **A local-first software factory for coding agents.** A ticket moves through 13 states and 32 transitions. Eight workflow roles propose the work. One append-only `## Audit` records every move. Two human gates stop the line.
> The interesting part is not that agents write code. It is that the *engine*, not the agent, owns the state. Roles emit typed envelopes validated against zod schemas, illegal transitions are refused before a file is touched, and a dispatch that reaches a human gate exits with `TICKET_NOT_DISPATCHABLE` instead of guessing.
>
> TypeScript · Node 24 · LangGraph (deterministic subgraphs, SQLite checkpoints) · MCP · MIT — and `npm run smoke` drives a full ticket to `done` with no LLM, no network, and no coding agent.

<p align="center">
  <img src="docs/assets/demo-smoke.gif" width="900" alt="Terminal: npm run smoke passes three end-to-end tests, then l3sf route prints the active model route" />
</p>

## Demo

Two recordings. Both are real runs.

### The smoke run — no model, no network

`npm run smoke` drives one ticket from `needs-triage` to `done` through the CLI, using canned envelopes in place of a model, so it needs no LLM, no network, and no `opencode` binary. `l3sf route` then prints the model route the factory will actually use. The recording is at the top of this page.

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/assets/01-smoke.png" alt="npm run smoke: 3 tests pass"><br><sub><b>End-to-end without a model</b> — one ticket, both gates, a valid audit</sub></td>
    <td width="50%" valign="top"><img src="docs/assets/02-route.png" alt="l3sf route prints model, provider, context window"><br><sub><b>The route is an artifact</b> — model, endpoint and limits, recorded per dispatch</sub></td>
  </tr>
</table>

### The QA sweep — every transition, live

A full sweep against a dummy todo CLI, driven by the `l3sf-qa-e2e` skill: triage's three outcomes, refine and both human gates, implement → CI → review → verify → merge, the forced paths through the deterministic matrix, and the off-engine MCP bridge. 26 of the 26 drivable transitions, 71 minutes, one live model. Every transition in the recording is read back from the sweep's own logs; the commands and captions around them are written for the demo.

<p align="center">
  <img src="docs/assets/demo-e2e.gif" width="900" alt="Terminal: a QA sweep drives a ticket from needs-triage to done, replays the forced transition paths, and exercises the off-engine MCP bridge" />
</p>

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/assets/03-transitions.png" alt="The transition matrix: 26 drivable transitions, replayed through the CLI seam"><br><sub><b>Every transition, or a recorded reason why not</b> — the `blocked` family is legal, but current scope routes those failures to a human</sub></td>
    <td width="50%" valign="top"><img src="docs/assets/04-bridge.png" alt="The off-engine bridge: 10 tools advertised, typed errors on every failure path"><br><sub><b>The bridge is a parallel surface</b> — it writes specs and tickets, it never transitions state</sub></td>
  </tr>
</table>

The sweep's report — coverage matrices, the two findings it filed, and the benchmark comparison — is in [`.scratch/qa-e2e-2026-12-11/REPORT.md`](.scratch/qa-e2e-2026-12-11/REPORT.md).

---

## At a glance

| | |
| --- | --- |
| **States** | 13 canonical states, from `needs-triage` to `done` |
| **Transitions** | 32 (`T01`–`T32`), decided by `lib/orchestrator-decide.ts` |
| **Human gates** | 2: spec approval (`spec-awaiting-human`, T08) and merge approval (`awaiting-human-decision`, T26) |
| **Roles** | 8 workflow roles. 5 with a model loop: triage, refine, implement, review, verify (research nested inside refine). CI and merge are deterministic subgraphs |
| **Envelopes** | Typed, zod-validated, submitted through the MCP bridge as a tool input |
| **Audit** | Append-only, one NDJSON line per event, in the ticket's `## Audit`. Roles never write it |
| **CLI** | 17 verbs (`status`, `dispatch`, `answer-gate`, `drive`, `audit`, …) |
| **Tests** | 166 files, 1,986 tests. `npm run smoke` is the end-to-end proof |
| **QA sweep** | 26 of 26 drivable transitions, live and replayed. [`REPORT.md`](.scratch/qa-e2e-2026-12-11/REPORT.md) |
| **Decisions** | 30 ADRs under `docs/adr/` |
| **Stack** | TypeScript 5.7 · Node 24 · `@langchain/langgraph` · SQLite checkpoints · MCP |
| **License** | MIT |

---

## The problem

A coding agent can open a PR. What it cannot do is tell you, six hours later, which step approved the change, which model produced the diff, or why a ticket skipped review.

The usual answer is a chat transcript. Transcripts are not an audit: they are unordered, unbounded, and written by the same process they describe.

This project makes the workflow the artifact:

1. **The engine owns state.** A role can propose a transition. Only `orchestrator-decide` can accept it, and only if the transition table allows it from the ticket's current state.
2. **The envelope is typed.** A role submits its result through `submit_envelope`; the bridge validates it against the role's zod schema. A malformed envelope is rejected in the tool result, so the model corrects inside its own loop. Nothing is parsed out of prose.
3. **Humans cross the two gates.** `answer-gate` is the only verb that can move a ticket past `spec-awaiting-human` or `awaiting-human-decision`.
4. **Every move is recorded.** The engine appends one NDJSON event per transition, rejection, or note, including the model route that produced it.

---

## How it works

```mermaid
flowchart LR
    H(["Human"]) -->|"ticket / intake"| E["<b>Engine</b><br/>state machine<br/>append-only audit"]
    E -->|"dispatch one role"| C["opencode carrier<br/>private server per dispatch"]
    C --> R["<b>Role</b><br/>triage · refine · implement<br/>review · verify · merge"]
    R -->|"tool call: submit_envelope"| B["MCP bridge<br/>zod schema per role"]
    B -->|"validated envelope"| E
    E -->|"accepted transition"| T[("Target repo<br/>git + tests")]
    E -->|"gate state"| G{"Human gate"}
    G -->|"answer-gate"| E
    E -.->|"refused: TICKET_NOT_DISPATCHABLE"| C

    classDef gate fill:#fff3d4,stroke:#c80,stroke-width:1px,color:#000
    class G gate
```

The role never edits the ticket. It produces an envelope; the engine decides what the envelope is allowed to do. A dispatch that reaches a gate is refused before the carrier starts, and writes no audit event.

| Role | Produces | Proposes |
| --- | --- | --- |
| **triage** | Classification and the next step | T01, T02, T03 |
| **refine** | The 18-section spec, grounded in the repo and research | T06, T07 |
| **implement** | One test-first commit and the artifacts that bind it | T11, T12 |
| **review** | Findings on two axes: standards and spec | T17, T18, T19 |
| **verify** | Per-criterion evidence against the pinned commit | T20, T21, T23 |
| **merge** | The merge record (deterministic subgraph, no model loop) | T28, T29 |

Research is nested inside refine: it is a workflow role with its own prompt and toolset, reached from refine rather than by its own dispatch. CI and merge are deterministic subgraphs with no model loop. Eight workflow roles in total — triage, refine, research, implement, CI, review, verify, merge.

---

## Life of a ticket

| Step | Transition | State after | Who decides |
| --- | --- | --- | --- |
| Classify | T02 | `ready-to-spec` | triage |
| Write the spec | T06 | `spec-awaiting-human` | refine |
| **Approve the spec** | **T08** | **`ready-to-implement`** | **human** |
| Implement | T11 | `ready-for-ci` | implement |
| CI | T13 | `ready-for-review` | deterministic runner |
| Review | T18 | `ready-for-verify` | review |
| Verify | T20 | `awaiting-human-decision` | verify |
| **Approve the merge** | **T26** | **`ready-to-merge`** | **human** |
| Merge | T28 | `done` | merge |

Every other transition exists for a reason: `T01`/`T05` for missing context, `T09` to send a spec back, `T17`/`T21` to return work to the implementer, `T24`/`T25` to redirect a human decision, `T27` to close. The `blocked` family — `T04`, `T15`, `T22`, `T30`, `T31`, `T32` — is legal in the transition table and owned by the orchestrator, CI, verification and merge; in current scope no role proposes it, so those failures ask a human instead.

---

## The two gates

Only `l3sf answer-gate` crosses a gate. Everything else is refused.

| Gate | State | Question | What approval does |
| --- | --- | --- | --- |
| Spec | `spec-awaiting-human` | Is this the right spec at the right versions? | T08 → `ready-to-implement` |
| Merge | `awaiting-human-decision` | Is this diff acceptable to land? | T26 → `ready-to-merge` |

```bash
$ l3sf dispatch 01
{"kind":"refused","refusalCode":"TICKET_NOT_DISPATCHABLE","message":"dispatch is not available for state 'spec-awaiting-human'; this state has no dispatchable role (human gates run via `l3sf answer-gate`; needs-info and wontfix are resolved by other verbs)"}
```

The refusal is deliberate. It is also the cheapest test in the suite: the smoke run asserts that `dispatch` cannot cross either gate.

---

## The audit is the artifact

Each event is one line of JSON. Append-only, engine-written, and replayable.

```json
{"event_id":"evt-01J...","ticket_id":".scratch/library/issues/01-seed-authors.md","event_type":"transition","transition_id":"T11","from_state":"ready-to-implement","to_state":"ready-for-ci","actor_type":"agent","actor_id":"l3sf-implement","operation_id":"op-7f3...","reason":"test-first commit abc1234 binds all 4 criteria","evidence_refs":[{"artifact_id":"commit-abc1234"}],"timestamp":"2026-12-11T18:22:04.118Z","model":"openai/agnes-2.5-flash"}
```

`l3sf audit <ticket>` prints the section as line-delimited JSON. `evidence_refs` are how a later reviewer checks that the criteria were met by an artifact, not by a claim.

---

## Engineering decisions

The six that shape everything else. The full set is in [`docs/adr/`](docs/adr/).

| Decision | Why | Consequence |
| --- | --- | --- |
| **The engine owns the state machine** ([ADR-0007](docs/adr/0007-typescript-workflow-engine.md), [ADR-0030](docs/adr/0030-opencode-agent-runtime-for-role-loops.md)) | A role that can write its own status is not auditable | Roles propose; `orchestrator-decide` accepts or refuses |
| **The envelope is a tool input** ([ADR-0012](docs/adr/0012-envelope-output-object.md)) | Parsing JSON out of model prose fails at the edges and the failure is silent | Malformed envelopes are rejected in the tool result, and the model retries in-loop |
| **Single-install harness** ([ADR-0009](docs/adr/0009-single-install-harness.md)) | Copy-pasting the engine into every target drifts immediately | Targets carry docs only; `L3SF_HOME` is the install anchor |
| **Off-engine bridge is deliberately small** ([ADR-0028](docs/adr/0028-off-engine-spec-workflow-bridge.md)) | A second full surface would become a back door around the gates | Read-only tools plus the spec workflow; state mutation stays on-engine |
| **Policy is explicit and per-ticket** ([ADR-0025](docs/adr/0025-ticket-policy-auto-merge-and-auto-approve.md)) | Blanket auto-approve hides which ticket skipped the human | `Policy:` is written, scoped, and audited as `policy_write` |
| **Vocabulary is pinned** ([ADR-0029](docs/adr/0029-vocabulary-disambiguation.md)) | "Phase 1" meant two different things | Current scope / deferred scope; tool phase / parse phase |

---

## Quick start

**You need** Node 24 and git to install and run the smoke test. No model, no API key, no Docker. Dispatching a real role also needs the `opencode` CLI (see [Point it at a repo](#point-it-at-a-repo)).

```bash
git clone https://github.com/jnolasco-portfolio/l3sf.git
cd l3sf
npm ci
npm run typecheck
npm run smoke
```

Expected: three passing tests. The smoke drives one ticket `needs-triage → done` through the real CLI, both gates included, using canned envelopes instead of a model.

Check the install:

```bash
npx tsx bin/l3sf.ts boot-check --repo=$PWD
# {"kind":"ready"}
```

### Point it at a repo

The `l3sf` verbs drive a *target* repo, not this one. Put the CLI on your path once:

```bash
npm link
```

Then bootstrap a target:

```bash
cd /path/to/target
l3sf setup --non-interactive --tracker=github --labels=keep --layout=single
l3sf status           # tickets live at .scratch/<feature>/issues/
l3sf pending          # what is waiting on you
l3sf tick 01          # one step for ticket 01, stops at a gate
```

A ticket has to exist before `tick` can advance it. `l3sf intake --feature=<slug> --identity=ticket.md` adopts a raw body and runs triage, which is the first step that needs a model route and the `opencode` binary.

A model route is only needed when a role actually runs:

```bash
export L3SF_MODEL=openai/granite-4.1:8b
export L3SF_OPENAI_BASE_URL=http://localhost:11434/v1
export L3SF_OPENAI_API_KEY=sk-no-key-needed
l3sf route             # confirm the route before dispatching
```

Dispatching a model-loop role also needs the `opencode` CLI on `PATH` (or `OPENCODE_BIN` set): the carrier starts a private `opencode serve` for each dispatch. The read verbs, `answer-gate`, and the deterministic CI and merge roles do not need it.

---

## CLI

`l3sf --help` lists all 17 verbs. The ones you will use most:

| Verb | What it does |
| --- | --- |
| `status` | Every ticket with its current state and last audit timestamp |
| `pending` | Tickets waiting on a human, split by approvals and questions |
| `ticket` / `tickets` | Print one ticket, or list paths and states |
| `audit` | The `## Audit` history as line-delimited JSON |
| `intake` | Adopt a new ticket and run triage |
| `dispatch` | Run one role against one ticket, under its lock |
| `tick` | One step, cron-safe, never blocks on a gate |
| `drive` | Loop until a target state, a gate, or the budget |
| `answer-gate` | Record a human decision and resume |
| `route` | The active model, endpoint, context window and serving recipe |
| `setup` | Write the per-target docs surface |
| `boot-check` | Scaffold + tracker configuration check |
| `policy` | Read, apply or remove a ticket's `Policy:` directive |

The full contract, every flag and every refusal code is in [`docs/guide.md`](docs/guide.md).

---

## Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `L3SF_MODEL` | `openai/agnes-2.5-flash` | Model id, `provider/model`. A bare id lands on `openai` |
| `L3SF_OPENAI_BASE_URL` | — | Any OpenAI-compatible endpoint: Ollama, vLLM, llama.cpp, LM Studio, a hosted API |
| `L3SF_OPENAI_API_KEY` | — | Credentials for that endpoint |
| `L3SF_OPENAI_TIMEOUT_MS` | provider default | Per-request timeout |
| `L3SF_POLICY` | — | JSON policy gate, e.g. `{"webSearch":true}` |
| `L3SF_HOME` | resolved from `bin/l3sf.ts` | Install anchor |
| `OPENCODE_BIN` | `opencode` on `PATH` | Required by every model-loop dispatch — the carrier starts a private `opencode serve` per dispatch — and by `tui` and interactive `setup` |

`bin/l3sf.ts` loads `.env` from the repo root, filling only empty variables. `L3SF_MODEL` beats `l3sf.config.json`, which is walked up from the working directory.

---

## Testing

```bash
npm run typecheck   # tsc --noEmit
npm test            # 166 files, 1,986 tests
npm run smoke       # one ticket end-to-end, no LLM
npm run qa-sweep    # the full transition matrix
```

The suite needs no model and no network. The carrier tests use a replay cassette, and the smoke test substitutes canned envelopes for `opencode`.

CI runs Node 24, `npm ci`, typecheck, the full suite, and the smoke.

---

## Documentation map

| File | What is in it |
| --- | --- |
| [`docs/guide.md`](docs/guide.md) | Adopter guide: install, setup, every verb, every gate, troubleshooting |
| [`docs/spec.md`](docs/spec.md) | Authoritative spec: states, transitions T01–T32, audit contract |
| [`GLOSSARY.md`](GLOSSARY.md) | Domain vocabulary, used verbatim across the repo |
| [`docs/adr/`](docs/adr/) | 30 decisions and their rationale |
| [`AGENTS.md`](AGENTS.md) | How the repo is structured and where each contract lives |
| [`.scratch/`](.scratch/README.md) | The factory's own tickets and QA sweeps, kept as evidence |
| [`CHANGELOG.md`](CHANGELOG.md) | Milestones, newest first |

---

## Third-party

The runtime skills under `skills/l3sf-*` include modified forks of [mattpocock/skills](https://github.com/mattpocock/skills) (MIT). Each one carries a `Provenance:` line, and the upstream notice is reproduced in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

---

<div align="center">

**MIT** · built and dogfooded with L3SF itself

</div>
