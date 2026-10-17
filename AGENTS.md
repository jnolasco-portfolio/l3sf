## Agent skills

DSF ships two skill sets. The `dsf-` prefix disambiguates them.

- **Upstream** (mattpocock/skills) — `triage`, `implement`, `code-review`, `tdd`, `to-spec`, `to-tickets`. Tickets in upstream shape: `**Status:** ready-for-agent`, no `## Audit`, no DSF Canonical state names. The upstream `/implement` accepts `ready-for-agent` and emits an upstream-shaped commit.
- **DSF-runtime** (`skills/dsf-*`, `.opencode/skills/dsf-*`) — `dsf-triage`, `dsf-refine`, `dsf-implement`, `dsf-review`, `dsf-verify`, `dsf-merge`. Operates on DSF Canonical tickets: `Status: <TICKET_STATES-name>`, `## Audit` required, transitions gated by `lib/state-machine.ts`. The DSF-runtime `/implement` requires `ready-to-implement`.

Different contracts, different ticket shapes, different state machines. Two conflations still matter:

- **Vocabulary.** Upstream role names (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) are not DSF Canonical states. Triage proposes 3 outcomes, not 5. `blocked` is canonical but unreachable in current scope.
- **Ticket shape.** Tickets emitted by the vendored `/to-tickets` fork ship in upstream shape. They enter the DSF pipeline via `dsf intake`, which re-shapes them into DSF Canonical (`Status: needs-triage` + `## Audit`). Do not write DSF-shape tickets by hand or mix shapes in one file.
- **Off-Engine skill contract.** When the dsf-* skills are invoked outside `dsf run` / `dsf tui`, their contract is deliberately reduced: `dsf-to-spec` writes `intent.md` only and refuses the auto-chain, `dsf-refine` skips the research phase and refuses to produce `spec.md`, `dsf-research` returns null `context7_id` results and never invokes `web_search` via harness-native tooling. A partial read-only MCP bridge (`bin/dsf-mcp.ts`, ticket 03) exposes `read_file` / `search_files` / `search_content` / `context7_query` / `web_search` / `list_artifacts` / `read_artifact` for off-engine harnesses; state-mutating tools remain absent. A third tool set on the same bridge (`SPEC_WORKFLOW_TOOL_NAMES`, ADR-0028) exposes `dsf_refine` and `dsf_to_tickets` for off-engine spec authoring — writes `spec.md` and per-ticket files but does not transition engine state, does not append to `## Audit`, and does not relax the precondition guard. See `docs/agents/off-engine-skill-contract.md` and `docs/adr/0028-off-engine-spec-workflow-bridge.md`.

### Issue tracker

Issues live as markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Per-ticket branch parents

DSF-runtime `/implement` creates the per-ticket branch `NN-<slug>` with hardcoded `git checkout -b NN-<slug> <integration-branch>`. That is wrong when the ticket declares a blocking edge. Before branching, resolve the parent:

1. If `**Blocked by:**` names `NN`, and branch `NN-<slug>` exists locally and is not merged into the integration branch, branch off `NN-<slug>`.
2. Otherwise branch off the integration branch.

Branching a dependent ticket off the integration branch leaves the work it depends on absent. Example: `.scratch/refine-spec-sidecar/` is `01 → 02 → 03`, and ticket 02 edits a function that exists only in ticket 01's commit. The upstream `/implement` does not use this branch scheme (it operates on worktrees the harness manages).

Full policy in `docs/agents/issue-tracker.md` § Branch parents.

### Triage labels

Five canonical upstream role names: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Written to `**Status:**` lines in `.scratch/<feature>/issues/*.md`.

Two `triage-labels.md` files exist in different domains:
- `docs/agents/triage-labels.md` — consumed upstream config (not DSF code)
- `skills/dsf-setup-matt-pocock-skills/triage-labels.md` — DSF-customized fork

DSF's Canonical ticket states (`TICKET_STATES`, 13 names in `lib/state-machine.ts`) are a separate vocabulary owned by the DSF Engine.

### Domain docs

Single-context layout: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Development flow

**Skill discovery.** `<DSF_HOME>/.opencode/skills` is a symlink to `<DSF_HOME>/skills/`. When cwd is inside `<DSF_HOME>`, opencode's project-level walk registers all 15 skills. From a target repo the walk finds nothing; `dsf tui` and `dsf setup` cover that case by writing `<DSF_HOME>/.opencode/opencode.json` with `skills: ["<DSF_HOME>/skills"]` before the spawn, and `<target>/.opencode/opencode.json` via `ensureTargetSkillRegistration` (`OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` is set on the subprocess env; the long-running daemon reads the per-target file via its cwd-relative config walk). `dsf setup` appends `/.opencode/opencode.json  # DSF runtime artifact; machine-specific path` to the target's `.gitignore` because the file's content includes the absolute `$DSF_HOME` path; `dsf tui` does not. The helper is idempotent and merges into any existing `<target>/.opencode/opencode.json`.

**Scopes.**
- Light (direct commits): `skills/`, `agents/`, `.opencode/plugins/`, `docs/agents/`, `docs/adr/`, `GLOSSARY.md`. Vendored skills ship a `Provenance:` block.
- Heavy (state-machine required): `lib/`, `bin/`, `lib/engine/langgraph/prompts/`, `lib/engine/langgraph/subgraphs/`, seam services. Work goes through upstream `/to-tickets` and the upstream five-role state machine.

DSF's `dsf` verb surface is the runtime that drives target repos — not how DSF itself is developed. Loading a DSF-runtime skill or running a `dsf <verb>` to author or implement a ticket on this repo is a category error.
