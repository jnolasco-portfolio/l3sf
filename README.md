# Dark Software Factory

A local-LLM agentic software factory: a single-install Harness that drives
tickets through a canonical state machine from `needs-triage` to `done`.
Six Workers (Triage, Refine, Implement, Review, Verify, Merge) propose
transitions; the `dsf` CLI Engine records them in an append-only
`## Audit`; humans make the consequential decisions at two gates.

- `GLOSSARY.md` — domain glossary
- `docs/spec.md` — authoritative specification (v0.5; states, transitions T01–T32, audit contract)
- `docs/guide.md` — adopter guide (install, setup, every verb, every gate, troubleshooting)
- `docs/adr/0009-single-install-harness.md` — the single-install distribution decision
- `docs/adr/0012-envelope-output-object.md` — typed envelopes via `submit_envelope` tool call (no text parsing)
- `docs/adr/0030-opencode-agent-runtime-for-role-loops.md` — all roles run on the opencode agent runtime via the carrier

This README is the **2-minute quickstart**. The full reference is in
`docs/guide.md`.

---

## Recent changes

- **2026-10-24 Corridor complete — carrier-only path.** All six LLM roles (triage, refine, research, implement, review, verify) now run on the opencode carrier. The native LangGraph loop, guard stack, corrective re-parse, and context-compaction policy were deleted. A fresh corridor target was driven end-to-end: T02→T06→T08→T11→T13→T18→T20→T26→T28 in 115 steps across five dispatches, zero `Unknown tool` lines, commit `16a7174`, all 8 acceptance criteria passed. All 33 corridor tickets are closed with `Status: done`. `npm test` 1880/1880, `tsc --noEmit` clean.
- **2026-10-24 Bridge readiness gate.** The first tool call of every dispatch failed with `Unknown tool 'dsf.<name>'` because the MCP bridge had not finished connecting when the prompt was sent. The carrier now starts a private `opencode serve --port 0`, polls `GET /api/mcp` until the bridge reports `connected`, then sends the prompt with `run --server`. Ticket `/33`.
- **2026-10-14 QA E2E sweep — T11 + T20 verify fix.** The implement agent now lands T11 (`ready-to-implement` → `ready-for-ci`) reliably with Ornith-1.5-35B (14 steps avg). Ticket 06 drove the full lifecycle T02→T06→T08→T11→T13→T18→T20→T26→T28 (done). The verify dispatch now consistently emits envelopes where `result: "passed"` matches all criterion statuses — enforced by `validateVerificationAnalysis` in `lib/verify-analysis.ts` (lines 360-368). All tests pass: 1880/1880.
- **v0.6 envelope as tool input (2026-09-28).** `docs/spec.md` updated to reflect ADR-0012: the envelope is now a tool input (`submit_envelope`) validated against the role's schema at call time, not parsed from text at the end of a turn. Malformed envelopes are rejected in the tool result so the model corrects in its own loop. Prompts no longer carry `<agent_result>` wrapping instructions.
- **Off-engine spec-workflow bridge (ADR-0028).** A third MCP tool set (`SPEC_WORKFLOW_TOOL_NAMES`) ships alongside the read-only and state-mutating sets. `dsf_refine` and `dsf_to_tickets` write `.scratch/<feature>/spec.md` and per-ticket files off-engine; the bridge does not transition state and does not relax the precondition guard.
- **Skill directory cleanup.** The stale `.opencode/skills/` source tree has been removed; runtime skills live at `skills/<role>/` and are the only location imported from `lib/`, `tests/`, and `bin/`.

---

## 1. Install the Harness (one time per machine)

```sh
git clone https://github.com/anomalyco/dark-factory.git
cd dark-factory
npm install
```

The Engine ships the CLI, the six bundled role prompts, the carrier, the seam services, and the DSF-runtime skills (`skills/<role>/`).
The clone directory is `DSF_HOME`; the Engine resolves it from `bin/dsf.ts`'s
`import.meta.url` at startup.

After install, create the opencode skills symlink so `dsf tui` and
`dsf setup` can surface the DSF runtime skills inside opencode:

```sh
ln -sfn ${PWD}/skills ${PWD}/.opencode/skills
```

This is idempotent (`-f` replaces any stale symlink). Repeat it if you ever
re-clone or reinstall the harness.

Expose `dsf` on `PATH` (optional):

```sh
npm link    # or `npm install -g .` from the Engine directory
```

Verify the install:

```sh
dsf boot-check --repo=/path/to/dark-factory
# {"kind":"ready"}
```

The Harness dogfoods against its own source repo (`--repo=<DSF_HOME>`
succeeds at boot-check).

## 2. Setup a target

`dsf setup` is the per-target bootstrap. Run it once per Target repo
inside the directory you want to drive:

```sh
cd /path/to/target-repo
dsf setup
```

From a TTY the verb spawns `opencode tui` with a banner naming the
`setup-matt-pocock-skills` skill — pick your tracker (GitHub / GitLab /
local / other), triage-label policy, and context layout, and the skill
authors the per-target docs surface.

For scripted / CI onboarding, run non-interactive:

```sh
dsf setup --non-interactive \
  --tracker=github --labels=keep --layout=single
```

Required flags in non-interactive mode: `--tracker`, `--labels`,
`--layout`. `--force` overwrites existing `docs/agents/*.md` files.
`--dry-run` prints the would-write list as JSON without writing.
`--agent-file=claude` switches the agent file from the default
`AGENTS.md` to `CLAUDE.md`.

`dsf setup` writes (idempotently):

- `AGENTS.md` (or `CLAUDE.md`) with the `## Agent skills` block
- `docs/agents/issue-tracker.md`
- `docs/agents/triage-labels.md`
- `docs/agents/domain.md`
- `.env.example` — provider env-key template (see §3)
- `/.env` and `/.opencode/opencode.json` appended to `.gitignore`

`dsf setup` auto-inits git if the directory is not a repo
(`git init`). If the repo has no prior commits, setup makes an
initial commit (`chore: initial commit with dsf scaffold`) so other
Engine verbs accept the target.

## 3. Configure provider / model

DSF roles run on the opencode carrier. After `dsf setup`, copy the dropped
`.env.example` to `.env`, fill in keys for one provider, and source
the file:

```sh
cp .env.example .env
$EDITOR .env            # fill in the keys for one provider; remove the other block
set -a; source .env; set +a   # or: export $(grep -v '^#' .env | xargs)
```

DSF resolves the LLM in two layers: a **model id** (with precedence)
that picks the provider/model, and **provider credentials** (no
precedence — set the env vars the SDK reads directly).

### Model id resolution (precedence, first match wins)

The model id has the format `provider/<id>` (e.g.
`anthropic/claude-sonnet-4-5`, `openai/<your-model>`). Resolution:

1. `DSF_MODEL` env var.
2. `dsf.config.json` `model` field — a `"<provider>/<id>"` string or a
   `{ "<role>": "<provider>/<id>" }` per-role map, walked up from cwd.
   Optional team-shared config; `dsf setup` does not create it.
3. Built-in default (`openai/agnes-2.5-flash`).

### Provider credentials (no precedence)

Once the model id is resolved, the SDK reads its own env vars. There
is no precedence chain — set the ones that match your provider id:

| Model id | Env vars the SDK reads |
| --- | --- |
| `anthropic/<id>` | `ANTHROPIC_API_KEY` (the built-in adapter reads it directly) |
| `openai/<id>` | `DSF_OPENAI_BASE_URL` (or `OPENAI_BASE_URL`) and `DSF_OPENAI_API_KEY` (or `OPENAI_API_KEY`) |

If `DSF_MODEL` names an unknown provider, or any required env var is
missing, dispatch refuses with `SPAWN_FAILED — <role> could not resolve
a model`. Triage steps in `docs/guide.md` §10.

A `.env` file is the credential store. `dsf.config.json` holds
non-secret model pinning. Putting `apiKey` in `dsf.config.json` would
risk leaking it via `git add`.

Before you commit a route as the default, vet it against the role probe
matrix: `npm run eval-model -- --model=<id> --base-url=<url>` (see
`skills/eval-model/SKILL.md`). Model-route verdicts are
quantization-specific, not family-wide.

## 4. Drive a Target repo (first ticket, end-to-end)

```sh
cd /path/to/target-repo

# 1. Produce a ticket Refine can spec, then adopt it into the pipeline.
# Refine needs a *lift surface* to build a spec from: either a `## Spec`
# block or a `**Source:**` field pointing at a durable spec. The
# spec-first chain writes one:
#   /dsf-grill-with-docs -> sharpen the design; writes GLOSSARY.md + docs/adr/
#   /dsf-to-spec    -> .scratch/<feature>/intent.md, then auto-chains
#                      dsf-refine to write .scratch/<feature>/spec.md
#   /dsf-to-tickets -> .scratch/<feature>/issues/NN-<slug>.md, each with
#                      a `**Source:** <spec.md>` field
# All run in your coding CLI. Then adopt the ticket (this runs Triage):
dsf intake --feature=hello-world \
  --identity=.scratch/hello-world/issues/01-add-a-greeting-endpoint.md

# 2. Run Refine to build the spec. The ticket carries **Source:**, so Refine
# lifts the 18 sections and lands the ticket at the spec gate:
dsf dispatch 01 --feature=hello-world
# {"kind":"transition","transition_id":"T06","from_state":"ready-to-spec","to_state":"spec-awaiting-human"}

# 3. See what's blocking on you.
dsf pending --approvals
# 01  hello-world  spec-awaiting-human  …

# 4. Approve the spec Refine produced (Refine printed the exact versions
# in the ticket body — pass them back to bind the approval).
dsf answer-gate 01 --feature=hello-world \
  --decision=approve_refinement --spec-version=<from-ticket> \
  --acceptance-criteria-version=<from-ticket>

# 5. Drive the rest of the workers. Use one verb per step:
#    - `dsf resume <NN>`   : interactive — one step, exits at gates.
#    - `dsf tick <NN>`     : cron-safe — one step, never blocks on gates.
#    - `dsf drive <NN>`    : loop — runs until a gate or --until state.
dsf resume 01 --feature=hello-world
# … after each worker completes, re-run; the final gate is merge approval.

# 6. Ship.
dsf answer-gate 01 --feature=hello-world --decision=ship

# 7. Inspect the audit history.
dsf audit 01 --feature=hello-world
```

That's the loop: `dsf resume` (interactive), `dsf tick` / `dsf drive`
(automation) between gates, `dsf answer-gate` at gates, `dsf status` /
`dsf pending` / `dsf audit` whenever you want to look.

**The raw-prompt shortcut stops one step early.** `dsf run --prompt=`
intakes, runs Triage, then runs Refine — but a bare prompt is not a
lift surface, so Refine returns T07 (`needs-info`) and the verb refuses
with `RUN_NO_GATE` instead of reporting an empty gate:

```sh
dsf run --prompt="Add a greeting endpoint that returns canned hello-world JSON" \
        --feature=hello-world
# {"kind":"refused","refusalCode":"RUN_NO_GATE","message":"ticket 01 did not reach a human gate; …"}
```

`dsf run --prompt=-` reads the prompt from stdin if you prefer a heredoc.

`--repo` defaults to the git-toplevel of cwd; omit it when running `dsf`
in the target repo's root.

## 5. The two human gates

| Gate | Ticket state | Who crosses it | Decisions |
| --- | --- | --- | --- |
| **Gate 1 — refinement approval** | `spec-awaiting-human` | human, via `dsf answer-gate` | `approve_refinement` / `request_changes` / `reject` |
| **Gate 2 — merge decision** | `awaiting-human-decision` | human, via `dsf answer-gate` | `ship` / `iterate` / `request_changes` / `approve_scope_change` / `kill` / `roll_back` |

Workers never cross these. `dsf dispatch` at a gate state exits with
`TICKET_NOT_DISPATCHABLE` and writes no audit event. The only way across
is `dsf answer-gate`. Full decision semantics in `docs/guide.md`.

## 6. Spec'ing features: `/dsf-grill-with-docs`, `/dsf-to-spec`, `/dsf-to-tickets`

All three skills are DSF-authored and run **by you in your coding CLI**
before the Engine sees the tickets. They are not Engine verbs.

- **`/dsf-grill-with-docs`** (`skills/dsf-grill-with-docs/`) is the front
  end when the design isn't settled. It pairs `dsf-grilling` (a relentless
  interview) with `dsf-domain-modeling`, which records resolved terms in
  `GLOSSARY.md` and drafts ADR candidates. When you confirm shared
  understanding it hands off to `/dsf-to-spec`.
- **`/dsf-to-spec`** (`skills/dsf-to-spec/`) synthesizes the current
  conversation into a durable spec. It writes the draft
  `.scratch/<feature-slug>/intent.md`, then auto-chains `dsf-refine`
  to produce the 18-section `.scratch/<feature-slug>/spec.md`
  (ADR-0020).
- **`/dsf-to-tickets`** (`skills/dsf-to-tickets/`) breaks a spec into
  vertical-slice tickets at
  `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`,
  blockers first. Each ticket carries `**Source:** <spec.md>` and
  `Status: needs-triage`, so it enters the same pipeline as a raw
  `dsf intake` request.

Refine can only build a spec from a *lift surface*: a `## Spec` block
in the ticket body, or a `**Source:**` field pointing at a parent spec
(`skills/dsf-refine/SKILL.md`). Tickets from `/dsf-to-tickets` carry
`**Source:**`. A ticket with neither surface lands at `needs-info`
(T07) — that is why the raw-prompt shortcut in § 4 stops at
Triage + Refine and refuses with `RUN_NO_GATE`.

Start at `/dsf-grill-with-docs` when the design isn't settled; it hands
off to `/dsf-to-spec`. If you already have a spec from another source,
jump straight to `/dsf-to-tickets`. Adopting a raw request directly with
`dsf run --prompt=` or `dsf intake --feature=<slug> --identity=<file>`
is supported, but the ticket stops at `needs-info` until you supply a
lift surface (see `docs/guide.md` § 9).

## 7. About opencode

**Opencode is not part of the Harness.** The workflow runtime
(`dsf run`, `dsf dispatch`, `dsf resume`, `dsf answer-gate`, `dsf status`,
…) does not require it.

`dsf tui` is an optional convenience that spawns opencode as a
subprocess for the human's interactive session,
with `OPENCODE_CONFIG_DIR` pointing at `<DSF_HOME>/.opencode`.
The harness ships its six runtime skills at `skills/<role>/` (triage,
refine, implement, review, verify, merge) plus the vendored forks and
DSF-authored helpers (15 total). Each `dsf tui` (and `dsf setup`)
writes `<DSF_HOME>/.opencode/opencode.json` with `skills:
["<DSF_HOME>/skills"]` so opencode's config-dir scan surfaces DSF
skills in target repos (where the project-level `.opencode/skills`
walk finds nothing). `dsf setup` and `dsf tui` also write
`<target>/.opencode/opencode.json` so the long-running opencode
service picks up DSF skills via its cwd-relative config walk in the
target repo. `dsf setup` adds the file to the target's `.gitignore`
(the absolute `$DSF_HOME` path is machine-specific and would pin
other developers to one install location). A vanilla opencode
session without `dsf tui` doesn't see the file and stays clean.

```sh
# Either install on PATH, or point the engine at the binary:
export OPENCODE_BIN=/path/to/opencode
```

`dsf setup` is the CLI launcher for the
`setup-matt-pocock-skills` skill: it spawns opencode's TUI in the
target repo with the same wiring as `dsf tui`, names the skill in a
banner, and lets the human walk through the interview. For scripted
onboarding, pass `--non-interactive` with
`--tracker=<github|gitlab|local|other> --labels=keep --layout=<single|multi>`
to write the per-target docs surface without the TUI. The skill
itself remains the source of truth for what gets written.

Without opencode, drop `dsf tui` from your loop and use the engine
verbs directly — they cover everything the factory needs. Full
troubleshooting in `docs/guide.md` (`OPENCODE_BIN_NOT_FOUND`,
`not_in_git_repo`, etc.).

---

## More in the guide

`docs/guide.md` covers:

- Full state machine walkthrough (every transition T01–T32 the Engine accepts)
- Every verb, every flag (`intake`, `run`, `dispatch`, `resume`, `tick`, `drive`, `answer-gate`, `status`, `tickets`, `ticket`, `audit`, `pending`, `tui`, `setup`, `boot-check`, `policy`)
- The two gates in full (every `--decision` value and what it does to state)
- `needs-info` re-entry procedure
- Intake flow vs `/dsf-grill-with-docs`+`/dsf-to-spec`+`/dsf-to-tickets` flow
- Audit event format
- Off-engine tooling (the MCP bridge and the four chain skills; § 11)

## Off-engine tooling

DSF ships a partial MCP bridge (`bin/dsf-mcp.ts`) for off-engine harnesses — code that runs without `dsf run` / `dsf tui` reachable. The bridge is deliberately a parallel surface to the canonical state machine:

- It advertises the read-only subset (`READ_ONLY_TOOL_NAMES`: `read_file`, `search_files`, `search_content`, `context7_query`, `web_search`, `list_artifacts`, `read_artifact`, `git_status`).
- It advertises the spec-workflow subset (`SPEC_WORKFLOW_TOOL_NAMES`, ADR-0028: `dsf_refine`, `dsf_to_tickets`) — these write `.scratch/<feature>/spec.md` and per-ticket files off-engine, then enter the canonical pipeline via `dsf intake`.
- The state-mutating subset (`STATE_MUTATING_TOOL_NAMES`: `skill_run`, `apply_patch`, `edit_file`, `write_file`, `append_audit`, `create_commit`, `run_tests`, `run_typecheck`, `run_command`, `inspect_git_diff`, `write_todo`) is deliberately absent. A client that names one gets a typed `ToolNotAvailable` JSON-RPC result; the engine's audit / state-machine path is not reachable off-engine.
- The four chain skills (`dsf-to-spec`, `dsf-refine`, `dsf-research`, `dsf-to-tickets`) continue to refuse the auto-chain off-engine — the bridge is not a back-door.

See [`docs/agents/off-engine-skill-contract.md`](docs/agents/off-engine-skill-contract.md) for the full contract, [ADR-0028](docs/adr/0028-off-engine-spec-workflow-bridge.md) for the design rationale, and [`docs/guide.md` § 11](docs/guide.md) for the adopter walkthrough.
- Migration from the ADR-0001 per-project copy-paste layout
- Architecture primer (Worker / Engine / `dsf tui` boundaries; ADR-0011)