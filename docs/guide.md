# L3SF adopter guide

This is the long-form reference for the Local LLM Software Factory. The
`README.md` is the 2-minute quickstart; come here for the full state
machine, every verb, every gate decision, and troubleshooting.

## Contents

- [1. Concepts](#1-concepts)
- [2. Install](#2-install)
- [3. Setup a Target](#3-setup-a-target)
- [4. Intake: getting a ticket into the pipeline](#4-intake-getting-a-ticket-into-the-pipeline)
- [5. Drive the workflow](#5-drive-the-workflow)
- [6. The state machine](#6-the-state-machine)
- [7. The two human gates (full)](#7-the-two-human-gates-full)
- [8. Observability: status, pending, audit](#8-observability-status-pending-audit)
- [9. needs-info: re-entering after triage/refine asked for context](#9-needs-info-re-entering-after-triage-or-refine-asked-for-context)
- [10. Troubleshooting](#10-troubleshooting)
- [11. Off-engine tooling: the MCP bridge and the chain skills](#11-off-engine-tooling-the-mcp-bridge-and-the-chain-skills)
- [12. Migration from ADR-0001 (per-project copy-paste)](#12-migration-from-adr-0001-per-project-copy-paste)

---

## 1. Concepts

**The Harness.** A single-install bundle: the `l3sf` CLI, the bundled role
prompts, the opencode carrier, seam services, and the L3SF-runtime skills
(`skills/l3sf-*/`). Cloned once into a `L3SF_HOME` directory; resolved at
runtime from `bin/l3sf.ts`.

**The Engine.** The `l3sf` CLI itself. It owns the canonical state
machine, the append-only `## Audit` log on every ticket, and the
ticket file (`Status:` + body) on disk. It does not own the model loop:
a role's LLM calls happen inside the carrier it spawns.

**A Worker.** One of Triage, Refine, Implement, Review, Verify,
Merge, CI. A model-loop Worker (Triage, Refine, Implement, Review,
Verify) runs on the opencode carrier: the engine prepares a throwaway
opencode project, starts a private `opencode serve` for it, waits until
the MCP bridge reports `connected`, then runs
`opencode run --agent l3sf-<role>`. The role reaches the Engine's tools
through the bridge and returns its envelope by calling `submit_envelope`
instead of emitting text. `l3sf dispatch <NN>` routes the ticket's
current state to the matching dispatch; the carrier drives the LLM, does
its piece of work, and returns a typed Dispatch Envelope proposing a
transition. The Engine decides whether to accept the proposal, records
the audit event, and rewrites the ticket. CI and Merge have no model
loop and run as deterministic subgraphs instead.

**Two human gates.** `spec-awaiting-human` (after Refine) and
`awaiting-human-decision` (after Verify). Both can only be crossed by
a human via `l3sf answer-gate`. Workers refuse at gate states.

**`l3sf tui`.** Optional convenience that spawns `opencode tui` as a
subprocess with `OPENCODE_CONFIG_DIR` pointing at the harness's bundled
agents/skills. Opencode is **not** part of the Harness — the binary must
be installed separately, or `OPENCODE_BIN` must point at it. The workflow
verbs work without it.

See ADR-0030 for the carrier architecture decision.

---

## 2. Install

```sh
git clone https://github.com/jnolasco-portfolio/l3sf.git
cd l3sf
npm install
```

The clone directory is `L3SF_HOME`; the Engine resolves it from
`bin/l3sf.ts`'s `import.meta.url` at startup.

`npm install` also wires the runtime skills into opencode by symlinking
`<L3SF_HOME>/.opencode/skills` → `<L3SF_HOME>/skills`. If you re-clone or
reinstall, re-run it (it is idempotent):

```sh
ln -sfn ${PWD}/skills ${PWD}/.opencode/skills
```

Expose `l3sf` on `PATH` (optional):

```sh
npm link    # or `npm install -g .` from the Engine directory
```

Verify:

```sh
l3sf boot-check --repo=/path/to/l3sf
# {"kind":"ready"}
```

The Harness dogfoods against its own source repo (`--repo=<L3SF_HOME>`
succeeds at boot-check).

**Environment prerequisites.**

- Node.js + npm (the Engine runs on `tsx`)
- git (L3SF requires a git-managed Target)
- `opencode` CLI on `PATH` (or `OPENCODE_BIN` set) — required by every
  dispatch of a model-loop role (triage, refine, implement, review,
  verify). The carrier starts a private `opencode serve` for each one
  (ADR-0030), so a dispatch without it fails with
  `OPENCODE_BIN_NOT_FOUND`. The read verbs, `answer-gate`, and the
  deterministic roles (ci, merge) do not need opencode.

---

## 3. Setup a Target

L3SF is one-install, many-targets. The Target carries only a small
**per-target docs surface**, written once per Target by the
`l3sf setup` verb (or by running the vendored `l3sf-setup-matt-pocock-skills`
skill directly in your coding CLI). The Engine itself never lands
in the Target.

### Recommended first-time flow

For a greenfield project, follow this sequence:

```sh
mkdir <mono-repo-name>
cd <mono-repo-name>
l3sf setup                      # auto-inits git, writes the agent docs surface, commits if empty
```

`l3sf setup` writes the L3SF agent-facing files (`AGENTS.md`,
`docs/agents/*`) and registers the harness skills in
`.opencode/opencode.json`, so the `l3sf-*` skills resolve in the Target's
coding CLI. It leaves any existing `GLOSSARY.md` and `docs/adr/`
untouched. The Target is then ready for intake.

Then open the coding CLI in the Target and sharpen the design before you
adopt any ticket:

```sh
opencode                       # or claude, coder, etc.
```

Inside the CLI, run `/l3sf-grill-with-docs`. It interviews you about your
domain, creates `GLOSSARY.md` and `docs/adr/`, and hardens your ubiquitous
language — all before any code is written. Confirming shared
understanding hands off to `/l3sf-to-spec` (§ 4.1).

### Interactive setup (TTY)

```sh
cd /path/to/target-repo
l3sf setup
```

`l3sf setup` auto-initializes git if the directory is not already a repo
(`git init`, no refusenik). It then writes the per-target docs surface and,
if the repo has no prior commits, makes an initial commit (`chore: initial
commit with l3sf scaffold`). This spawns `opencode tui` in the target repo
with the harness env exported, names the `l3sf-setup-matt-pocock-skills` skill
in a banner, and lets you walk through the interview. You'll pick your
tracker (GitHub, GitLab, local, or other), triage-label policy, and context
layout.

If `git commit` fails (e.g., missing git user config), the verb refuses
with `SETUP_AUTO_COMMIT_FAILED`, stages the files for you, and leaves the
repo in a state where you can configure git and commit manually.

### Non-interactive setup (CI / scripts)

```sh
l3sf setup --non-interactive \
  --tracker=github --labels=keep --layout=single
```

Other flag combinations:

| Flag | Values | Required? |
| --- | --- | --- |
| `--tracker` | `github` / `gitlab` / `local` / `other` | Yes |
| `--tracker-desc` | Freeform paragraph | Only when `--tracker=other` |
| `--labels` | `keep` / `override` | Yes |
| `--layout` | `single` / `multi` | Yes |
| `--force` | (boolean) | No — skips `SETUP_FILES_EXIST` refusal |
| `--dry-run` | (boolean) | No — prints would-write list as JSON |
| `--agent-file` | `agents` / `claude` | No — defaults to `agents` |

This writes (idempotently):

- `AGENTS.md` with the `## Agent skills` block
- `docs/agents/issue-tracker.md`
- `docs/agents/triage-labels.md`
- `docs/agents/domain.md`
- `.env.example` (only when absent) — provider env-key template; the
  user's own copy lives in `.env`, which `l3sf setup` adds to
  `.gitignore` so credentials never land in a commit
- `/.env` and `/.opencode/opencode.json` appended to `.gitignore`

Nothing else from the Harness lands in the Target. `bin/`, `lib/`,
`skills/`, `prompts/` all stay in `L3SF_HOME`. The retired `l3sf tui --scaffold`
form is gone — `l3sf setup` is now the canonical entry point for target
repos.

### Provider / model credentials

L3SF roles run on the opencode carrier. `l3sf setup` drops a `.env.example`
template at the target so the workflow is: copy, fill in, source — no
committed secrets.

```sh
cd /path/to/target-repo
cp .env.example .env
$EDITOR .env
set -a; source .env; set +a
```

The template ships two commented blocks, one per supported provider.
Pick one, fill in the keys, leave the other commented. After that,
L3SF resolves the LLM in two layers: a **model id** (with precedence)
that picks the provider/model, and **provider credentials** (no
precedence — set the env vars the SDK reads directly).

#### Layer 1 — Model id resolution (precedence, first match wins)

The model id has the format `provider/<id>` (e.g.
`anthropic/claude-sonnet-4-5`, `openai/<your-model>`).
`lib/ai/provider.ts:resolveModelId` walks:

1. `L3SF_MODEL` env var.
2. `l3sf.config.json` `model` field — a `"<provider>/<id>"` string or a
   `{ "<role>": "<provider>/<id>" }` per-role map, walked up from cwd.
   Optional team-shared config; `l3sf setup` does not create it.
3. Built-in default (`openai/agnes-2.5-flash`).

#### Layer 2 — Provider credentials (no precedence)

Once the id is resolved, `providerFactory(name)` constructs the
adapter. The SDK reads its own env vars directly — no precedence chain
applies, and a missing required var throws
`AiError("MODEL_NOT_CONFIGURED")` which dispatch wraps as
`SPAWN_FAILED`:

| Model id | Required env vars (SDK-side) |
| --- | --- |
| `anthropic/<id>` | `ANTHROPIC_API_KEY` (built-in adapter reads it from `process.env` itself; no base URL needed) |
| `openai/<id>` | `L3SF_OPENAI_BASE_URL` (or `OPENAI_BASE_URL`) and `L3SF_OPENAI_API_KEY` (or `OPENAI_API_KEY`) |

`providerFactory` only wires `anthropic` and `openai`. Any other
provider name — including typoed or hallucinated ones — raises
`MODEL_NOT_CONFIGURED` with the known providers list in the message.

#### How the carrier routes a dispatch

The carrier (the mechanism that runs every role dispatch) reads the
model from the same resolution layer you configured — `L3SF_MODEL`,
`l3sf.config.json`, or the built-in default — and always passes it to
the harness as `--model`. It also writes a `providers` entry into the
per-dispatch configuration so the dispatch's provider and endpoint are
determined by L3SF's configuration, not by the harness's defaults or the
operator's ambient environment variables.

When `L3SF_MODEL` names an `openai/<id>` route, the carrier declares the
endpoint from `L3SF_OPENAI_BASE_URL` and `L3SF_OPENAI_API_KEY` in that
entry, so a stray `OPENROUTER_API_KEY` in the shell cannot redirect the
dispatch. When `L3SF_MODEL` names a provider the carrier does not know
how to declare (e.g. `anthropic/<id>`), the model id is still named on
the invocation and the harness resolves the provider from the operator's
own configuration — a missing provider is a loud failure, not a silent
substitution.

`L3SF_OPENCODE_MODEL` is an explicit override for operators whose harness
provider has no L3SF equivalent. It names a harness-native
`provider/model` id directly and takes precedence when set. The
documented `L3SF_MODEL` is sufficient on its own.

#### Why two surfaces

Credentials go in `.env` (or shell `export`); model pinning goes in
`l3sf.config.json`. Putting `apiKey` in `l3sf.config.json` would invite
`git add`-ing the key to a remote — `l3sf.config.json` ships as a
commit-friendly file by design.

#### `l3sf route`

Print the model route the factory will actually use — model id, provider,
base URL, context window, and output-token limit, resolved by the same
precedence chain as a dispatch:

```sh
l3sf route [--role=<role>] [--format=json]
```

An unconfigured endpoint is a refusal (`MODEL_ROUTE_UNAVAILABLE`), not a
crash. Use it before dispatching a model-loop role, and paste its output
into a sweep report so a sweep-to-sweep comparison names the route it ran
against.

---

## 4. Intake: getting a ticket into the pipeline

A ticket reaches the spec gate (`spec-awaiting-human`) only if Refine can
build the 18-section spec from a *lift surface*: a `## Spec` block in the
ticket body (`body-lift`), or a `**Source:**` field pointing at a parent
spec file (`source-pointer-lift`). See `lib/engine/langgraph/prompts/l3sf-refine.md` § 2.
Which path you take depends on what you already have.

### 4.1 No spec yet: author one, then adopt the tickets

All three skills are L3SF-authored and run **by you in your coding CLI**
before the Engine sees the tickets. They are not Engine verbs.

- `/l3sf-grill-with-docs` (`skills/l3sf-grill-with-docs/`) is the default
  front end. It pairs `l3sf-grilling` (a relentless interview) with
  `l3sf-domain-modeling`, which records resolved terms in `GLOSSARY.md`
  and drafts ADR candidates. It hands off to `/l3sf-to-spec` once you
  confirm shared understanding. Skip it only if you already have a spec
  from another source.
- `/l3sf-to-spec` (`skills/l3sf-to-spec/`) synthesizes the current
  conversation into a durable spec. It writes the draft
  `.scratch/<feature>/intent.md`, then auto-chains `l3sf-refine` to
  produce the 18-section `.scratch/<feature>/spec.md` (ADR-0020).
- `/l3sf-to-tickets` (`skills/l3sf-to-tickets/`) breaks a spec into
  vertical-slice tickets at `.scratch/<feature>/issues/<NN>-<slug>.md`,
  numbered from `01`, blockers first. Each ticket carries
  `**Source:** <spec.md>` and `Status: needs-triage`.

Then adopt each ticket and run Refine:

```sh
l3sf intake --feature=hello-world \
  --identity=.scratch/hello-world/issues/01-add-a-greeting-endpoint.md
l3sf dispatch 01 --feature=hello-world
```

`l3sf intake` normalizes the body, stamps `Status: needs-triage`, appends
an `intake normalized` audit note, then dispatches Triage
(`needs-triage → ready-to-spec`). The follow-up `l3sf dispatch` runs
Refine; the ticket carries `**Source:**`, so Refine produces `spec.md`
and the ticket lands at `spec-awaiting-human` (§ 5, § 7).

### 4.2 You already have a ticket file: adopt it

`l3sf intake --feature=<slug> --identity=<path>` adopts any local ticket
file into the pipeline. The file **must** carry a lift surface — a
`## Spec` block or a `**Source:**` field — or Refine has nothing to lift
from and the ticket stops at `needs-info` (T07). A bare request file with
neither surface cannot reach the spec gate; run `/l3sf-to-spec` first
instead.

---

## 5. Drive the workflow

After intake, the ticket is at `needs-triage`. From there:

```sh
l3sf dispatch <NN> --feature=<slug>   # run whichever worker the state resolves to
l3sf resume <NN> --feature=<slug>     # same; convenience that knows the route
l3sf tick <NN> --feature=<slug>       # one-step advance; stops at gates, never blocks
l3sf drive <NN> --feature=<slug>      # loop until gate or named --until state
```

Between worker runs, the Engine rewrites the ticket with the next
state and writes an `## Audit` event. You re-run `l3sf resume` (or
`l3sf dispatch`) until the ticket reaches a gate or `done`.

At a gate, `l3sf dispatch` refuses with `TICKET_NOT_DISPATCHABLE`
and writes no audit event. The only way across is `l3sf answer-gate`
(see §7).

### Automation verbs: `tick` and `drive`

`l3sf tick` and `l3sf drive` are cron-friendly wrappers around a single
ticket. They exist so a script can advance a ticket without writing
bash loops — each verb does one thing and exits cleanly.

| Verb | Job | Gate handling | Loop? |
| --- | --- | --- | --- |
| `l3sf resume <NN>` | One step, interactive | Prints hint, exits 1 | No |
| `l3sf tick <NN>` | One step, cron-safe | Stops at gate, exits 0 | No |
| `l3sf drive <NN>` | Loop until gate or `--until` | Stops at gate, exits 0 | Yes |

#### `l3sf tick`

Advance one ticket by one step. Use when you want the same behaviour
as `l3sf resume` but the verb should never block a cron job on a human
gate.

```sh
l3sf tick 01 --feature=hello-world [--on-gate=pause|report|skip]
            [--dry-run] [--max-wallclock=30s]
```

- **Gate state**: `--on-gate=report` (default) prints a JSON hint and
  exits 0; `pause` and `skip` both exit 0 with no stdout.
- **Terminal state** (`done` / `wontfix`): refuses `TICKET_TERMINAL`,
  exits 1.
- **`needs-info` / `wontfix`**: refuses `TICKET_NOT_RESUMABLE`, exits 1.
- **`--dry-run`**: prints `{kind:"dry_run",role,from_state}` without
  dispatching, exits 0.
- **`--max-wallclock`**: bounds wallclock per dispatch (accepts `1ms`,
  `30s`, `5m`, `1h`). On timeout, refuses `TICKET_TIMEOUT`, exits 1;
  the Sqlite checkpointer persists the partial run so the next tick
  resumes the same thread.

#### `l3sf drive`

Advance one ticket through Sub-agents until the named `--until` state,
a human gate, the budget runs out, or a dispatch fails. Use when you
want `l3sf resume`'s loop in one verb.

```sh
l3sf drive 01 --feature=hello-world
            [--until=<state>] [--budget=<N>]
            [--on-gate=pause|report|skip]
            [--dry-run] [--max-wallclock=<duration>]
```

- **Default budget**: 9 (one full happy-path chain T02..T28). Raise
  or lower as needed.
- **`--until=<state>`**: loop until the ticket reaches the named state.
  A `--until=current-state` no-op exits 0 with
  `{kind:"already_at_until_state"}`.
- **Gate state**: same as `tick`; exits 0, `--on-gate=report` prints
  the gate hint on stdout.
- **Budget exhausted before `--until`**: refuses `BUDGET_EXHAUSTED`,
  exits 1 with the final state in the message.
- **Dispatch failure mid-loop**: refuses `BUDGET_EXHAUSTED` referencing
  the dispatch's refusal code (`DISPATCH_FAILED`, `DISPATCH_REJECTED`,
  `TICKET_TIMEOUT`); the audit log carries all in-flight transitions.

### Per-ticket policy (`l3sf policy`)

A ticket's `Policy:` field is the per-ticket automation switch
(ADR-0025): it records whether the ticket skips the merge gate
(`auto-merge`) and/or the spec gate (`auto-approve-spec`). The `l3sf
policy` verb is the only writer of `Policy:`; each change appends a
`policy_write` audit event.

```sh
l3sf policy show [--json]
l3sf policy apply  --feature=<slug> [--work-type=<t>] [--status=<s>]
                   [--urgency=<u>] [--impact=<i>]
                   [--auto-merge=true|false] [--auto-approve-spec=true|false]
                   [--yes] [--force]
l3sf policy remove --feature=<slug> [--work-type=<t>] [--status=<s>]
                   [--urgency=<u>] [--impact=<i>] [--yes] [--force]
```

- **`show`**: every ticket in the repo with its current `Policy:` value
  (or `<unset>`).
- **`apply` / `remove`**: match tickets on the structured directive and
  write (or clear) the `Policy:` on each. Refuses to overwrite an
  existing `Policy:` without `--force`, so a hand-set policy sticks.

---

### GitHub-path dispatch (`l3sf dispatch --gh-repo=<owner/repo>`)

When `docs/agents/issue-tracker.md` declares `# Issue tracker: GitHub`,
`l3sf dispatch <NN>` requires `--gh-repo=<owner/repo>` to dispatch the
GitHub-path runtime (mirrors `l3sf answer-gate`). Omitting the flag on a
GitHub-tracker repo refuses with `GH_REPO_REQUIRED`; supplying it on a
non-GitHub tracker refuses with `GH_REPO_NOT_APPLICABLE`. Both refusals
exit 1 without writing any audit event.

The T06 dispatch on the GitHub path probes PR-A (the issue's closing
PR, opened at T06 by `proposeT06FromGhPath`) before invoking the
Refine Sub-agent. Three `gh` calls: `gh pr list --repo <repo> --search
"issue:<NN> in:title"`, `gh pr view <PR-A> --json headRefOid`, and
`gh api repos/<repo>/contents/.scratch/<feature>/spec.md?ref=<headSha>`.

- **Durable PR-A** (spec present, parseable, `iter` matches, all 18
  template sections): the dispatch fast-forwards with a
  `l3sf-spec-probe` envelope, skipping the Sub-agent. `grep
  "l3sf-spec-probe"` against the audit log finds fast-forwards.
- **Absent PR-A** (no closing PR, or `iter` mismatch, or any probe
  failure): the dispatch runs the local `l3sf-refine` Sub-agent for
  spec content, then calls `proposeT06FromGhPath` to open PR-A via
  the seven-step pipeline (`git rev-parse main`, `git checkout -b
  spec/<NN>-<slug> main`, `git add`, `git commit`, `git push -u`,
  `gh pr create --base main --head spec/<NN>-<slug>`, `gh issue
  comment <n>`). The issue-tracker side is a `gh`/`git` CLI seam,
  not a dedicated GitHub Sub-agent. The seam's envelope carries
  `agent: "l3sf-refine"` (the worker that produced the spec content);
  `grep "proposeT06FromGhPath"` (or `grep "PR-A opened"`) against the
  audit log finds GH-path fallthrough envelopes.

Read-only observation:

| Verb | Shows |
| --- | --- |
| `l3sf status` | every ticket, `Status:` + last audit timestamp |
| `l3sf tickets` | every ticket path/slug + status |
| `l3sf ticket <NN>` | full ticket body |
| `l3sf audit <NN>` | `## Audit` history as line-delimited JSON |
| `l3sf pending` | tickets blocking on a human gate |

All take `--feature=<slug>`. `status`, `tickets`, and `pending`
also take `--format=json`.

---

## 6. The state machine

13 canonical states in `lib/state-machine.ts` `TICKET_STATES`.
Current-scope transitions (the 9 you'll see end-to-end on the happy
path):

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

All 32 transitions are current scope — `lib/state-machine.ts` carries 30 of
them in the `TRANSITIONS` array with the per-transition `scope` flag set to
`true` for every definition (T31 and T32 are synthesized in
`findLegalTransition`), so the flag excludes nothing today. The `blocked`
family (T04, T15, T22, T30, T31, T32) was activated in `ac63f71` and is
legal in `findLegalTransition`, but no current-scope Sub-agent proposes
`blocked`: an infrastructure failure during CI, verification, or merge asks
a human (`awaiting-human-decision`) instead. The other states (`needs-info`,
`wontfix`, `done`, `blocked`) are reachable through the transitions listed
in `docs/spec.md`; that document holds the full T01–T32 table.

---

## 7. The two human gates (full)

> Agents produce evidence and recommendations; humans make consequential decisions.

**Gate 1 — refinement approval (`spec-awaiting-human`).**

Refine has written the spec and stamped its version. The approval
is **bound to the exact spec/criteria versions** Refine emitted —
changing either is a new transition.

```sh
l3sf answer-gate 01 --feature=hello-world \
  --decision=approve_refinement \
  --spec-version=<from-ticket> \
  --acceptance-criteria-version=<from-ticket>
```

Decisions:

| Decision | Result |
| --- | --- |
| `approve_refinement` | `spec-awaiting-human` → `ready-to-implement` (requires `--spec-version` and `--acceptance-criteria-version`) |
| `request_changes` | → `ready-to-spec` (Refine re-runs) |
| `reject` | → `wontfix` |

**Gate 2 — merge decision (`awaiting-human-decision`).**

```sh
l3sf answer-gate 01 --feature=hello-world --decision=ship
```

Decisions:

| Decision | Result |
| --- | --- |
| `ship` | → `ready-to-merge` (Merge runs, lands at `done`) |
| `iterate` / `request_changes` | → `ready-to-implement` (Implement re-runs) |
| `approve_scope_change` | → `ready-to-spec` (Refine re-runs against new scope) |
| `kill` | → `wontfix` |
| `roll_back` | → `ready-to-implement` (re-runs against the prior commit) |

---

## 8. Observability: status, pending, audit

```sh
l3sf status --feature=hello-world
l3sf pending --approvals              # tickets at spec-awaiting-human or ready-to-merge
l3sf pending --questions              # tickets at awaiting-human-decision escalations
l3sf audit 01 --feature=hello-world   # full line-delimited JSON audit trail
```

Every `## Audit` event records actor, timestamp, transition id,
rationale, and evidence. Approvals are bound to the exact
spec/criteria/commit they name — re-running with different values
is a new audit event, not a silent overwrite.

---

## 9. needs-info: re-entering after triage or refine asked for context

If Triage or Refine decided they didn't have enough context, the
ticket is at `needs-info` and the question is recorded under
`## Comments`. Current scope ships no verb that leaves `needs-info`; to
re-enter, edit the ticket body with your answer, re-stamp
`Status: needs-triage`, and re-run `l3sf dispatch`. The Engine
treats this as a fresh intake (with the original `## Comments`
preserved).

---

## 10. Troubleshooting

**`OPENCODE_BIN_NOT_FOUND`**

Any dispatch of a model-loop role needs opencode: the carrier starts a
private `opencode serve` for the dispatch (ADR-0030). Install on `PATH` or set:

```sh
export OPENCODE_BIN=/path/to/opencode
```

`l3sf tui` and interactive `l3sf setup` need it too. The read verbs
(`l3sf status`, `l3sf tickets`, `l3sf ticket`, `l3sf audit`, `l3sf pending`),
`l3sf answer-gate`, and the deterministic roles (ci, merge) do not.

**`not_in_git_repo`**

`l3sf` requires a git-managed Target. For `l3sf setup` this is automatic
— the verb runs `git init` if none exists. For all other verbs the
Target must already be a git repo; run from inside the worktree or pass
`--repo=<path-to-git-worktree>`.

**`TICKET_NOT_DISPATCHABLE`**

You tried to `l3sf dispatch` at a gate state. The Engine refuses
gate-state dispatch by design. Use `l3sf answer-gate` instead.

**`RUN_NO_GATE`**

`l3sf run --prompt=` ran Triage and Refine but the ticket did not land
on a human gate, so the verb refuses (exit 1) instead of reporting an
empty gate as success. The message names the ticket's actual state;
`needs-info` is the common one.

Cause: the ticket carries no *lift surface*, so Refine returned T07
(`needs-info`). A raw prompt string is not a lift surface. Refine
needs either a `## Spec` block in the ticket body or a `**Source:**`
field pointing at a durable spec (`lib/engine/langgraph/prompts/l3sf-refine.md` § 2).

Fix: produce the ticket through the spec-first chain —
`/l3sf-to-spec` then `/l3sf-to-tickets` — so it carries `**Source:**`,
then `l3sf intake` it. To recover an existing ticket, add the surface
and re-enter per § 9.

**`l3sf boot-check` returns something other than `{"kind":"ready"}`**

The harness couldn't find its own state. Check that you're running
`l3sf` from inside the cloned directory (or that `L3SF_HOME` is
correctly resolved).

**Audit event missing or `## Audit` empty**

Should not happen on current-scope transitions. If it does, file a bug —
the audit log is the canonical record and every accepted transition
must produce one.

**`SPAWN_FAILED — <role> could not resolve a model`**

The carrier's route resolution (`lib/engine/opencode-carrier-route.ts`, which
calls `lib/ai/provider.ts:resolveModelIdWithSource`) failed. The error
originates in one of the two resolution layers (§3.4):

- **Layer 1 (model id):** `resolveModelId` could not resolve a model
  id from `L3SF_MODEL`, `l3sf.config.json`, or the built-in default.
  The carrier now refuses before spawning when no model is configured
  rather than falling through to the built-in default.
- **Layer 2 (provider credentials):** `providerFactory` rejected the
  resolved id. Either the provider name is unknown, or the SDK's
  required env vars are missing.


Quick triage:

1. Check `L3SF_MODEL` (env or in `l3sf.config.json`). If unset, the
    carrier refuses with a typed `SPAWN_FAILED` naming the missing
    configuration rather than falling through to the built-in default.
    Set `L3SF_MODEL`, or a `model` field in `l3sf.config.json`, or
    `L3SF_OPENCODE_MODEL` for a harness-native provider/model id.
2. For `anthropic/<id>` — confirm `ANTHROPIC_API_KEY` is set in the
    shell that runs `l3sf`. The carrier names the model on the
    invocation; a provider the harness does not know about is a loud
    failure.
3. For `openai/<id>` — confirm `L3SF_OPENAI_BASE_URL` (or
    `OPENAI_BASE_URL`) **and** `L3SF_OPENAI_API_KEY` (or `OPENAI_API_KEY`)
    are set. Without both, `resolveOpenAIConfig()` throws
    `MODEL_NOT_CONFIGURED` and the dispatch wraps it as `SPAWN_FAILED`.
4. If `L3SF_MODEL` names an unknown provider, `providerFactory`
    returns undefined and the resolver throws
    `MODEL_NOT_CONFIGURED`. Use one of the wired providers
    (`anthropic`, `openai`) — see `lib/ai/provider.ts`.


Run `l3sf setup` if you don't have a `.env` yet; it drops
`.env.example` and adds `/.env` to `.gitignore`.

---

## 11. Off-engine tooling: the MCP bridge and the chain skills

L3SF ships a partial MCP bridge and a reduced contract for the four chain skills. Together they let a user on a target repo (no `l3sf tui`, no `l3sf run --prompt` reachable) do real work — read files, run grounded research, refine an intent, slice a spec into tickets — without falling back to silently-degraded copies of the engine's tools.

### What "off-engine" means

An off-engine invocation is any path that does not have the l3sf runtime's tool surface available. The four chain skills (`l3sf-to-spec`, `l3sf-refine`, `l3sf-research`, `l3sf-to-tickets`) each carry a `## Preconditions` section that names the engine tool they need and a `## Standalone contract` section that documents what they do when the precondition is absent. The full contract is at [`docs/agents/off-engine-skill-contract.md`](agents/off-engine-skill-contract.md); the load-bearing tests are at `tests/skills/off-engine-guard.test.ts` and `tests/mcp/server.test.ts`.

### The MCP bridge

The bridge (`bin/l3sf-mcp.ts`, ADR-0001 ticket 03 + ADR-0028) advertises exactly the tools in `READ_ONLY_TOOL_NAMES ∪ SPEC_WORKFLOW_TOOL_NAMES`:

| Set | Members | What it does |
|---|---|---|
| `READ_ONLY_TOOL_NAMES` | `read_file`, `search_files`, `search_content`, `context7_query`, `web_search`, `list_artifacts`, `read_artifact`, `git_status` | Read-only research and file access. The same seams the engine's research sub-skill uses. |
| `SPEC_WORKFLOW_TOOL_NAMES` | `l3sf_refine`, `l3sf_to_tickets` | Writes `.scratch/<feature>/spec.md` and per-ticket files off-engine. Does not transition state. (ADR-0028.) |
| `STATE_MUTATING_TOOL_NAMES` | `skill_run`, `apply_patch`, `edit_file`, `write_file`, `append_audit`, `create_commit`, `run_tests`, `run_typecheck`, `run_command`, `inspect_git_diff`, `write_todo` | **Deliberately absent.** Naming one returns a typed `ToolNotAvailable` JSON-RPC result. |

A tool in `TOOL_NAMES` that escapes all three lists is a contract bug — `tests/mcp/server.test.ts` asserts the union property.

### Wiring the bridge into a target repo

`l3sf tui` and `l3sf setup` write the per-target wiring via `ensureL3sfSkillRegistration` / `ensureTargetSkillRegistration` (`lib/engine/verbs/opencode-skill-config.ts`). The wiring is one entry in the target's `opencode.json`:

```json
{
  "mcp": {
    "l3sf": {
      "type": "local",
      "command": ["tsx", "<L3SF_HOME>/bin/l3sf-mcp.ts"]
    }
  }
}
```

The merge preserves pre-existing `mcp.<other>`, `model`, `provider`, and `theme` keys. `l3sf setup` adds the file to the target's `.gitignore` (the absolute `$L3SF_HOME` path is machine-specific and would pin other developers to one install location); `l3sf tui` does not.

### Using the chain skills off-engine

The four chain skills still refuse the auto-chain off-engine:

- `l3sf-to-spec` writes `intent.md` only; refuses the auto-chain to `l3sf-refine`.
- `l3sf-refine` skips the research phase; refuses to produce `spec.md`.
- `l3sf-research` returns `context7_id: null`; never invokes `web_search` via harness-native tooling.
- `l3sf-to-tickets` slices the spec into tracer-bullets; single-step, no auto-chain.

The bridge picks up where the chain skills stop: an off-engine user can run `/l3sf-to-spec` to get `intent.md`, then call `l3sf_refine` via MCP to write `spec.md`, then call `l3sf_to_tickets` to slice it into per-ticket files. A subsequent `l3sf run --prompt` (or `l3sf tui`) drives the tickets through the canonical pipeline via `l3sf intake`. **The bridge is a parallel surface, not a back-door.**

### Typed errors

The bridge maps each spec-workflow failure to a JSON-RPC envelope with a stable `error` discriminator:

| Error | Trigger | Recovery |
|---|---|---|
| `MissingIntent` | `.scratch/<feature>/intent.md` is absent or empty. | Run `/l3sf-to-spec` first, or hand-author the intent. |
| `MissingSections` | `intent.md` is missing one or more of the 18 canonical section headings. | The error names the missing sections; the model can prompt the user for the gaps. |
| `SpecNotFound` | `.scratch/<feature>/spec.md` is absent (only `l3sf_to_tickets`). | Run `l3sf_refine` first. |
| `BraveSearchUnavailable` | Policy gate allows `web_search` but the seam cannot authenticate. | Set `BRAVE_SEARCH_API_KEY`, or disable `webSearch` in policy. |
| `NotYetImplemented` | A spec-workflow tool is advertised but its body has not yet landed. | Wait for the ticket that wires its body. |
| `ToolNotAvailable` | A `STATE_MUTATING_TOOL_NAMES` tool was named. | The bridge does not host state-mutating tools. Use `l3sf tui` / `l3sf run --prompt`. |

### Troubleshooting

**The bridge advertises fewer tools than expected.** Check that you're using the same `L3SF_HOME` for both the bridge and the wiring. The bridge's `tools/list` projection reads the three sets from `lib/mcp/server.ts`; rebuilding the harness (or `npm link`-ing) is the fix when the sets have changed.

**`MissingSections` lists headings that look correct.** The bridge matches the canonical `SPEC_SECTION_HEADINGS` verbatim. `## Error Handling Requirements` (no hyphen) and `## Error-Handling Requirements` (with hyphen) are different headings; only the canonical form (with hyphen) clears the gate. The `## Source notes` section at the bottom of `spec.md` carries any human prose whose heading does not match a canonical 18.

**`SpecNotFound` even though `spec.md` is on disk.** The bridge's `workspaceRoot` must be the directory under which `.scratch/<feature>/` lives. The default is `process.cwd()`; the wiring inherits from opencode's per-session cwd. Run the bridge from the target repo root, or set `--workspaceRoot` explicitly.

**Tickets written by `l3sf_to_tickets` fail `l3sf intake`.** Check the ticket file's `## Audit` heading — the bridge writes an empty anchor; `l3sf intake` populates it. If the heading is missing entirely, the bridge shape regressed; check `lib/spec-workflow/to-tickets.ts:renderTicket`.

**Three-set union test fails after a build.** A tool in `TOOL_NAMES` that escapes `READ_ONLY_TOOL_NAMES ∪ SPEC_WORKFLOW_TOOL_NAMES ∪ STATE_MUTATING_TOOL_NAMES` is a contract bug. Add the new name to one of the three sets; the test will tell you which one (the message names the offending tool).

---

## 12. Migration from ADR-0001 (per-project copy-paste)

Existing adopters that copied the bundle under ADR-0001 can switch
to the Harness by deleting the L3SF-implementation files the Target
currently carries:

```sh
cd /path/to/target
rm -rf bin/ lib/
rm -rf .opencode/agents/l3sf-*.md .opencode/skills/l3sf-triage .opencode/skills/l3sf-refine \
       .opencode/skills/l3sf-implement .opencode/skills/l3sf-review .opencode/skills/l3sf-verify \
       .opencode/skills/l3sf-merge
# Remove the L3SF keys from package.json (the `l3sf` field, the `l3sf` bin
# entry, and the l3sf/tsx/zod devDependencies — keep your own tsx/zod if
# you depend on them).
```

Then:

```sh
/l3sf-setup-matt-pocock-skills      # writes the per-target docs surface
l3sf run --prompt="..." --feature=hello-world --repo=$PWD   # intake a raw request; see § 4
```

The Target now carries only the per-target docs surface
(`AGENTS.md`, `docs/agents/*.md`). The Engine ships the skills,
the bundled role prompts, the opencode carrier, and the seam
services; the Target carries nothing L3SF-specific beyond the
Scaffold.