---
status: accepted
---

# Distribution: single-install Engine + LangGraph subgraphs + plain TS services

L3SF is distributed as a single-install Engine — one machine-local install (`<L3SF_HOME>/bin/l3sf.ts` + `lib/` + `lib/engine/langgraph/{prompts,subgraphs}/` + the seam services + `.opencode/skills/` + `tui` support) — that drives one or more Target repos through the vendored `setup-matt-pocock-skills` skill (writes the per-target docs surface: `AGENTS.md` `## Agent skills` block, `docs/agents/{issue-tracker,triage-labels,domain}.md`). Upstream users do not copy L3SF's skills, `bin/`, `lib/`, or `package.json` into the Target; the skill writes the only L3SF-related surface the Target carries.

This supersedes ADR-0001 (per-project copy-paste distribution). The original framing — "single-install **Harness**" shipping worker agents and an opencode config (ADR-0009 as written at acceptance, and the opencode-integration acceptances E1/E2/E4) — was superseded by ADR-0011 (ticket 13): the install no longer ships a worker runtime; it ships the Engine + LangGraph subgraphs + plain TS services.

## Context

ADR-0001 distributed L3SF as a copy-pasted bundle that upstream users manually copied into a Target's `.opencode/agents/` and `.opencode/skills/`. That model accumulated drift: every L3SF release required a re-copy on every Target, the per-role agent prompts and the L3SF-runtime skills drifted across projects, and the Engine (`bin/l3sf.ts` + `lib/`) had to live inside every Target's `package.json`. The harness flow collapses the per-Target copy-paste into a one-time-per-machine install + a per-Target flow: the vendored `setup-matt-pocock-skills` skill (per-target docs surface) followed by `l3sf run --prompt` (intake). Drift evaporates for `skills/`, `bin/`, and `lib/`; one-place upgrade; per-target docs refresh is plain text.

## Decision

L3SF is a single install of the Engine. One install per machine. The Engine resolves `L3SF_HOME` from `bin/l3sf.ts`'s `import.meta.url` (with `realpathSync` for symlinked installs), caches it for the lifetime of the process, and uses it for every path that depends on the install layout (bundled role-prompt lookup, workspaces directory, skills directory). `process.cwd()` retains no role in Engine internals; it survives only as the default value of `--repo` for verbs that accept it.

The Target repo is independent of L3SF. The only L3SF-related surface the Target carries is the per-target docs surface that the vendored `setup-matt-pocock-skills` skill writes (see the **Amendment** section below):

- `AGENTS.md` (or `CLAUDE.md` if it already exists) with the `## Agent skills` block per the L3SF fork of `setup-matt-pocock-skills`.
- `docs/agents/issue-tracker.md`
- `docs/agents/triage-labels.md`
- `docs/agents/domain.md`

The vendored `setup-matt-pocock-skills` skill does NOT copy L3SF's `bin/`, `lib/`, `skills/`, or modify `package.json`. It runs idempotently. The `shadowed_by_project_opencode` refusal was retired with the verb that owned it — see the **Amendment** section below. (The retired worker-agent layout made this a runtime-concern; with ADR-0011 the refusal is no longer needed — a Target carrying the old surface would shadow the human-facing `l3sf tui` config, but no L3SF verb currently detects it.)

The Engine's bundled role-prompt lookup walks from `L3SF_HOME` (resolved once at startup, not `process.cwd()`), bundle-first over `lib/engine/langgraph/prompts/`. The router resolves the verb's effective target to `git rev-parse --show-toplevel` of the `--repo=<path>` (or `process.cwd()` default), and refuses with `not_in_git_repo` when not in a git worktree. `l3sf setup` is the exception: it auto-initializes git via `git init` so a user can start from an empty directory; all other verbs still refuse.

The Dispatch Primitive (ADR-0007 + ADR-0008) is unchanged in *external* shape — `runAgent({ role, ... }) → Envelope`, every transition a worker proposes flows through the typed decision procedure — but its *internal* shape is now in-process LangGraph subgraphs per role (ADR-0011): no spawn, no provider registry, no `--auto`, no harness env (`OPENCODE_CONFIG_DIR` / `OPENCODE_PERMISSION` / `OPENCODE_CONFIG_CONTENT`), no worker binary on the runtime path.

### Migration history

- **Update (migration, ticket 01):** the harness env layer was retired with the carrier migration: the Dispatch Primitive no longer injected `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, or `OPENCODE_CONFIG_CONTENT`, and the install no longer required `opencode` on `PATH` for `l3sf boot-check`. The default carrier was a configured worker binary (`LocalProvider`); each role moved to its LangGraph subgraph in tickets 04–10.
- **Update (ticket 13 / ADR-0011):** the worker binary itself is gone. This ADR's "single-install harness" framing is now "single-install Engine + LangGraph subgraphs + plain TS services", and its opencode-integration acceptances (E1/E2/E4) are retired observations — see the section below.

## Amendment: retire `l3sf scaffold` and `l3sf tui --scaffold`

The `l3sf scaffold` verb and the `l3sf tui --scaffold` flag chain are retired. The per-target docs surface is now written by the vendored `l3sf-setup-matt-pocock-skills` skill (lives at `<L3SF_HOME>/skills/l3sf-setup-matt-pocock-skills/`), invoked on the adopter's coding CLI.

**Reason.** File ownership collision. The vendored skill already produced the same four artifacts — `AGENTS.md` `## Agent skills` block, `docs/agents/{issue-tracker,triage-labels,domain}.md` — and `l3sf scaffold` duplicated that work without owning anything the skill didn't. Two writers for the same files meant drift risk: the Engine's `TRIAGE_LABELS_CONTENT` (upstream identity vocabulary) and the vendored skill's `triage-labels.md` (L3SF fork, 5-state mapping) were already diverging. Removing the verb collapses the writers to one and removes a stale refusal code (`shadowed_by_project_opencode`).

**Surface changes.**

- `lib/engine/verbs/scaffold.ts` deleted.
- `lib/engine/router.ts` no longer registers the `scaffold` verb.
- `lib/engine/verbs/tui.ts` no longer chains `scaffold` on `--scaffold`; unknown flags fail at argv parsing.
- `lib/boot-check.ts` recovery message no longer mentions `l3sf scaffold`; it points only at the skill.
- `tests/scaffold.test.ts` deleted.
- `docs/agents/{issue-tracker,triage-labels,domain}.md` and the `## Agent skills` block in `AGENTS.md` are now written by the vendored skill alone.

**First-time-on-target recipe (post-amendment).**

```sh
cd /path/to/target
l3sf setup                      # auto-inits git, writes the docs surface, commits if empty
l3sf run --prompt="..." --feature=<slug> --repo=$PWD   # intake
```

`l3sf setup` is the only verb that auto-initializes git if none exists. All
other verbs require the Target to already be a git repo.

For greenfield projects, run `/grill-with-docs` in your coding CLI before
`l3sf setup` to create `GLOSSARY.md` and ADRs; the setup verb will preserve
them.

The Engine assumes the docs surface exists on the Target before the first verb runs. `l3sf boot-check` refuses with `tracker_unconfigured` otherwise.

## Opencode-integration acceptance conditions (retired with ADR-0011)

Four opencode behaviors the Harness used to depend on; each was a CI-stable bootstrap probe under `tests/harness-bootstrap/`. As of ADR-0011 the opencode-era worker runtime is deleted, so these are no longer engine invariants: **E1, E2, and E4 are retired** (the probes stay on disk as hermetic historical observations of opencode itself — the e2 probe's header carries the "retired observation (ADR-0011)" note). **E3 remains engine behavior** and its probe stays a live gate.

- **E1 — `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode` skill discovery** — *retired.* No worker is spawned, so no config dir is shipped per spawn. The L3SF runtime skills still ship under `.opencode/skills/` and are consumed in-process (typed `roleTools` bindings) plus the human-facing `l3sf tui` sessions.
- **E2 — `OPENCODE_CONFIG_CONTENT` precedence pinning** — *retired.* The engine ships no `OPENCODE_CONFIG_CONTENT`; per-role permission policy lives in `lib/engine/harness-permissions.ts` / `harness-gate.ts` (evaluated by the Engine and the `l3sf tui` plugin), pinned by `tests/engine/harness-gate.test.ts`. The e2-precedence probe remains as a retired historical fixture.
- **E3 — `L3SF_HOME` symlink hygiene via `realpathSync`** — **retained.** `L3SF_HOME` is computed once at engine startup from `bin/l3sf.ts`'s `import.meta.url`, then `realpathSync`'d so symlinked installs resolve cleanly. The probe (`tests/harness-bootstrap/e3-symlink.test.ts`) stays live.
- **E4 — no cwd-relative opencode state** — *retired.* Workers no longer run as external sessions, so there is no worker-side cwd-relative state to leak. The concern is now governed structurally: every workflow role's tools run inside the ticket's Workspace (`workspace.kind: "local" | "worktree"`, ticket 12).

## Considered options

- *Keep ADR-0001's per-project copy-paste distribution* — rejected: drift accumulates, every L3SF release requires a re-copy on every Target, and the per-Target `bin/`, `lib/` were a maintenance burden. The single-install flow collapses this to a one-time-per-machine install.
- *Global opencode config (`~/.config/opencode/...`)* — rejected: leaks L3SF into projects that don't want it and complicates the cross-contamination boundary. (Moot under ADR-0011 — the install ships no opencode config for spawning at all.)
- *npm package + post-install script* — rejected: the install reads skills/prompts from disk, not registries; introduces a dependency layer; the flow stays on a plain `git clone` + `npm install`.
- *Single-install install + per-target scaffold* — chosen: drift evaporates for `skills/`, `bin/`, `lib/` and the bundled prompts; one-place upgrade; per-target scaffold refresh is plain text. Under ADR-0011 the install's per-role contract is enforced in-process (policy gate + harness gate), not by shipping a per-spawn config.

## Consequences

- Upstream projects no longer accumulate L3SF-version drift. `bin/`, `lib/`, `lib/engine/langgraph/`, the seam services, and `skills/` live in one place (the install) and one place upgrades. The per-target docs surface is plain text the Target commits; a fresh `git clone` of a Target + `/l3sf-setup-matt-pocock-skills` is a complete bootstrap (the Engine's docs surface comes from the skill, not the Engine).
- The L3SF repo is no longer "imported" into other repos; the install is a separate one-way dependency. The Target only carries the per-target docs surface.
- `L3SF_HOME` is the single resolved anchor for every Engine-internal path lookup. `process.cwd()` is no longer the source of truth for bundled role-prompt lookup, the workspaces directory, or the skills directory; it survives only as the default value of `--repo` for verbs that accept it (T08).
- The opencode-integration acceptances E1/E2/E4 are retired (ADR-0011); E3 (`L3SF_HOME` symlink hygiene) remains Engine behavior with a live probe. The retired probes stay on disk as historical fixtures.
- Existing ADR-0001 follows the existing `ADR-0002 → ADR-0007` supersession precedent: `ADR-0001`'s status header is updated to `superseded by ADR-0009`.
- For L3SF development inside the install repo, dogfooding is now legal: `--repo=<L3SF_HOME>` succeeds at `boot-check` (the previous `self-hosting` refusal code is retired, since `--repo=<L3SF_HOME>` pins identity). The install's own source repo runs through the same `l3sf` verbs as any other Target.