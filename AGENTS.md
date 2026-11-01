# Dark Software Factory (DSF)

A TypeScript CLI engine that drives tickets through a canonical state machine.
The engine owns ticket state and the append-only `## Audit`; the roles only
*propose* transitions, and humans cross the two gates.

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Full suite — 166 test files, ~2m15s |
| `npx tsx --test tests/path/to/file.test.ts` | One test file |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run smoke` | One ticket `needs-triage` → `done` with canned envelopes (no LLM, no network) |
| `npm run qa-sweep` | Full transition matrix |
| `npm run dsf -- <verb>` | The CLI. `dsf --help` lists all 17 verbs |
| `npm run boot-check` | Scaffold + tracker config check |
| `npm run eval-model -- --model=<id> --base-url=<url>` | Vet a model route before committing it |

- **A new test file must be added to `package.json` `scripts.test`.** That script
  enumerates files explicitly — there is no glob. A file that is not listed never
  runs and CI stays green. `tests/test-suite-registration.test.ts` fails both
  ways (missing from the script, and named-but-absent).
- There is **no `lint` script**. The CI recipe for this repo is install →
  typecheck → test; `lib/ci-runner.ts` derives it from `package.json` scripts.
- Run `npm run typecheck` before `npm test`. `tsc` is far faster and catches most
  breakage first.

## Architecture

- `bin/dsf.ts` → `lib/engine/router.ts` → `lib/engine/verbs/<verb>.ts`. The router
  holds a `REGISTRY` map; a new verb is a new file plus one registry entry.
- `lib/state-machine.ts` is the authority: `TICKET_STATES` (13 names) and
  `TRANSITIONS` (T01–T32). A role proposes a transition; `lib/orchestrator-decide.ts`
  decides whether it is legal.
- **Two human gates**, crossed only by `dsf answer-gate`: `spec-awaiting-human`
  (T08) and `awaiting-human-decision` (T26). `dsf dispatch` at a gate exits
  `TICKET_NOT_DISPATCHABLE` and writes no audit event.
- **How a role runs** (ADR-0030): `lib/engine/opencode-carrier.ts` starts a private
  `opencode serve`, waits until the MCP bridge reports `connected`, then runs
  `opencode run --server`. The role produces its envelope by calling the bridge's
  `submit_envelope` tool and the bridge validates it against the role's zod schema
  (ADR-0012 — the envelope is a tool input, never parsed out of the model's text).
  The dispatch runs in its own `/tmp/dsf-opencode-<role>-<thread>` git project, so
  the target repo gains no files.
- Roles with a model loop: triage, refine (research nested inside it), implement,
  review, verify. Deterministic roles — planner, ci, merge — run as subgraphs with
  no model loop. The `langgraph/` directory name is legacy; the native LangGraph
  role loop was retired in ADR-0030.
- **Where a role's instructions live:** `lib/engine/langgraph/prompts/dsf-<role>.md`
  is the single source of truth. The runtime-role `skills/dsf-<role>/SKILL.md`
  files were deleted; `tests/prompts/runtime-skills.test.ts` pins that contract.
  `skills/dsf-<role>/schemas.ts` is the envelope schema and
  `skills/dsf-<role>/tools-bind.ts` is the tool wiring.
- `agents/dsf-<role>.md` at the repo root are **role cards** — documentation that
  points at the real prompt file. They are not prompt source.
- `lib/engine/seams/` is where external IO lives — repository (local and GitHub),
  artifact-store, workspace, context7, web-search, policy-gate, todo-store,
  http-transport, skill-registry. New external IO belongs in a seam, not in a
  verb.
- The same prompts directory holds the corrective sections (`corrective-*.md`).

### Off-engine

Outside `dsf run` / `dsf tui`, the skill contract is deliberately reduced:
`dsf-to-spec` writes `intent.md` only, `dsf-refine` refuses to produce `spec.md`,
`dsf-research` returns null `context7_id` and never calls `web_search` through
host tooling. `bin/dsf-mcp.ts` advertises the read-only set (`read_file`,
`search_files`, `search_content`, `context7_query`, `web_search`,
`list_artifacts`, `read_artifact`, `git_status`) plus the spec-workflow set
(`dsf_refine`, `dsf_to_tickets`, ADR-0028). The state-mutating tools are absent by
design. Full contract: `docs/agents/off-engine-skill-contract.md`.

## Vocabulary traps

- A ticket's `**Status:**` holds a **DSF Canonical state** (`TICKET_STATES`), not a
  mattpocock role label. `docs/agents/triage-labels.md` maps the five upstream
  roles onto canonical states.
- Only DSF-runtime skills are bundled: `skills/dsf-*` plus `skills/eval-model`.
  The upstream mattpocock skills (`triage`, `implement`, `code-review`, `tdd`,
  `to-spec`, `to-tickets`) are **not** vendored under their own names — the forks
  carry the `dsf-` prefix and a `Provenance:` block. Do not reintroduce upstream
  ticket shapes (`**Status:** ready-for-agent`, no `## Audit`).
- `blocked` **is** reachable: T04, T15, T22, T30, T31 and T32 were activated in
  `ac63f71`. Older docs claiming otherwise are stale.
- Current-scope triage emits exactly `needs-info`, `ready-to-spec`, `wontfix`.
- ADR-0029 renamed the ambiguous "Phase 1 / Phase 2": feature scope is **current
  scope** / **deferred scope**; the execution model is **tool phase** / **parse
  phase**. `TransitionDefinition.phase1` became `scope` (always true, kept for
  compatibility). Do not write "Phase 1" or "Phase 2".

## Skills

The `dsf-` prefix is the only disambiguator. Runtime roles live at
`skills/dsf-<role>/` (schemas + tool bindings, no `SKILL.md`); chain and helper
skills keep a `SKILL.md` (`dsf-to-spec`, `dsf-to-tickets`, `dsf-grill-with-docs`,
`dsf-grilling`, `dsf-domain-modeling`, `dsf-caveman-commit`,
`dsf-setup-matt-pocock-skills`, `dsf-vendor-skill`). Vendored forks ship a
`Provenance:` block; local edits are the source of truth.

## Agent skills

- **Off-Engine skill contract.** Outside `dsf run` / `dsf tui` the chain skills
  refuse to fabricate provenance, and the bridge exposes only the read-only and
  spec-workflow tool sets. See `docs/agents/off-engine-skill-contract.md`.

### Issue tracker

Local Markdown: issues live in `.scratch/<feature>/issues/`. See
`docs/agents/issue-tracker.md`.

### Triage labels

Five upstream roles map onto DSF Canonical states. See
`docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: one `GLOSSARY.md` and `docs/adr/` at the repo root. See
`docs/agents/domain.md`.

## Tickets and branches

- Tickets live at `.scratch/<feature>/issues/<NN>-<slug>.md`, numbered from `01`,
  blockers first. The `.md` files are tracked in git; only `.scratch/**/*.lock`
  and `*.tmp` are ignored.
- Ticket shape: `# NN: title`, then `**What to build:**`, `**Source:**`,
  `**Where:**`, `**Blocked by:**`, `**Status:**`, then the `- [ ]`
  acceptance-criteria checklist. `## Audit` is append-only and engine-owned —
  never hand-edit it.
- **Branch parents:** the per-ticket branch `NN-<slug>` must branch off the
  `**Blocked by:**` ticket's branch when that branch exists locally and is not
  merged into `main`; otherwise off `main`. Branching a dependent ticket off
  `main` leaves the work it depends on absent.
- Trunk is `main` (renamed from `master` on 2026-10-14).

## Environment

- `bin/dsf.ts` auto-loads `.env` from the resolved repo toplevel, filling only
  variables that are **empty** — an already-set shell variable wins.
- Model id precedence: `DSF_MODEL` → `dsf.config.json` `model` (per-role key
  first, then top-level string; walked up from cwd) → default
  `openai/agnes-2.5-flash`. Format is `provider/model`; a bare id lands on
  `openai`.
- Credentials: `DSF_OPENAI_BASE_URL` + `DSF_OPENAI_API_KEY` (or the bare
  `OPENAI_*`). Also `DSF_OPENAI_MAX_OUTPUT_TOKENS`,
  `DSF_OPENAI_MAX_OUTPUT_TOKENS_<ROLE>`, `DSF_OPENAI_CONTEXT_WINDOW`,
  `DSF_OPENAI_TIMEOUT_MS`.
- `DSF_POLICY` is a JSON policy gate, e.g. `{"webSearch":true}`. `web_search` is
  off unless enabled here or in `dsf.config.json` `policy.webSearch`.
- `OPENCODE_BIN` = path to the opencode binary. `REPLAY_SCRIPT` /
  `DSF_REPLAY_ENVELOPE` = deterministic replay with no LLM. `DSF_HOME` = the
  install anchor, resolved from `bin/dsf.ts`'s `import.meta.url`.
- `.env`, `.runs/` (sqlite checkpoints) and `.worktrees/` are gitignored.
  `.opencode/skills` is a symlink to `skills/` created by the `postinstall`
  script. `.opencode/opencode.json` is machine-specific (it embeds an absolute
  `$DSF_HOME` path) and is gitignored — it is what wires the `dsf` MCP bridge
  into an opencode session here.

## Commits

Never add a `Co-authored-by` trailer. Never add AI attribution (`Generated with`,
`Assisted-by`). `skills/dsf-caveman-commit/SKILL.md` overrides upstream on both
and cites this file as the source.

## Scopes

- **Light** (direct commits): `skills/`, `agents/`, `.opencode/plugins/`,
  `docs/agents/`, `docs/adr/`, `GLOSSARY.md`.
- **Heavy** (state-machine required): `lib/`, `bin/`,
  `lib/engine/langgraph/prompts/`, `lib/engine/langgraph/subgraphs/`, seam
  services.
- DSF's `dsf` verbs drive *target* repos. Running a DSF-runtime skill or a
  `dsf <verb>` to author or implement a ticket on this repo is a category error.

## Reference docs

- `docs/spec.md` — authoritative spec (states, transitions T01–T32, audit contract).
- `docs/guide.md` — adopter guide (install, setup, every verb, every gate).
- `GLOSSARY.md` — domain vocabulary; use its terms verbatim.
- `docs/adr/` — decisions and their rationale. Read the ADR before changing
  anything the ADR names.
