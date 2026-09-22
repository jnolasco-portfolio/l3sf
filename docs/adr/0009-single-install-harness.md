---
status: accepted
---

# Distribution: single-install harness + per-target scaffold

DSF is distributed as a single-install Harness — one machine-local install (`<DSF_HOME>/bin/dsf.ts` + `lib/` + `agents/dsf-<role>.md` + `.opencode/agents/` + `.opencode/skills/`) — that drives one or more Target repos through `dsf scaffold --repo=<path>` (writes the per-target docs surface: `AGENTS.md` `## Agent skills` block, `docs/agents/{issue-tracker,triage-labels,domain}.md`). Upstream users do not copy DSF's agents, skills, `bin/`, `lib/`, or `package.json` into the Target; the Scaffold writes the only DSF-related surface the Target carries.

This supersedes ADR-0001 (per-project copy-paste distribution).

## Context

ADR-0001 distributed DSF as a copy-pasted bundle that upstream users manually copied into a Target's `.opencode/agents/` and `.opencode/skills/`. That model accumulated drift: every DSF release required a re-copy on every Target, the per-role agent prompts and the DSF-runtime skills drifted across projects, and the Engine (`bin/dsf.ts` + `lib/`) had to live inside every Target's `package.json`. The harness flow collapses the per-Target copy-paste into a one-time-per-machine install + a per-Target two-command flow (`dsf tui --scaffold`, `dsf run --prompt`). Drift evaporates for `agents/`, `skills/`, `bin/`, and `lib/`; one-place upgrade; per-target scaffold refresh is plain text.

## Decision

DSF is a Harness. One install per machine. The Harness resolves `DSF_HOME` from `bin/dsf.ts`'s `import.meta.url` (with `realpathSync` for symlinked installs), caches it for the lifetime of the process, and uses it for every path that depends on the install layout (role-prompt lookup, opencode config dir, skills directory). `process.cwd()` retains no role in Engine internals; it survives only as the default value of `--repo` for verbs that accept it.

The Target repo is independent of DSF. The only DSF-related surface the Target carries is the per-target docs surface that `dsf scaffold --repo=<path>` writes:

- `AGENTS.md` (or `CLAUDE.md` if it already exists) with the `## Agent skills` block per the DSF fork of `setup-matt-pocock-skills`.
- `docs/agents/issue-tracker.md`
- `docs/agents/triage-labels.md`
- `docs/agents/domain.md`

`dsf scaffold` does NOT copy DSF's `bin/`, `lib/`, `agents/`, `skills/`, or modify `package.json`. It runs idempotently and refuses with `shadowed_by_project_opencode` if the Target carries planted `.opencode/agents/dsf-*.md` or matching DSF-runtime skill folders, since those would shadow the Harness's agents and skills.

The Engine's role-prompt lookup walks from `DSF_HOME` (resolved once at startup, not `process.cwd()`). The opencode provider's binary-resolution fallback (`dsf.opencodeBin` lookup) also walks from `DSF_HOME`. The router resolves the verb's effective target to `git rev-parse --show-toplevel` of the `--repo=<path>` (or `process.cwd()` default), and refuses with `not_in_git_repo` when not in a git worktree.

The Dispatch Primitive (ADR-0007 + ADR-0008) is unchanged in shape, but now spawns opencode with `--auto` and the harness env (`OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode`, `OPENCODE_PERMISSION` flipping `external_directory`/`doom_loop` to `allow`, `OPENCODE_CONFIG_CONTENT` carrying the per-role permission block). The agent frontmatter audit (ticket 05) locks every DSF role's permission surface to object-syntax granular rules, so `--auto`'s "auto-approve everything not explicitly denied" model is safe.

### Update (migration, ticket 01)

The harness env layer was retired with the carrier migration: the Dispatch
Primitive no longer injects `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, or
`OPENCODE_CONFIG_CONTENT`, and the harness no longer requires `opencode` on
`PATH` for `dsf boot-check`. The default carrier is a configured worker binary
(`LocalProvider`); each role moves to its LangGraph subgraph in tickets 04-10.
ADR-0011 (ticket 13) rewrites this ADR's distribution framing end to end.

## Opencode-integration acceptance conditions

Four opencode behaviors the Harness depends on; each is a CI-stable bootstrap probe under `tests/harness-bootstrap/`. If any probe fails, the design pivots to the alternative implementation recorded below; the probe's failure message names the pivot so the next ticket knows exactly what to change.

> **Migration (ticket 01):** E1, E2, and E4 ceased to be engine invariants —
> the Dispatch Primitive no longer injects `OPENCODE_CONFIG_DIR` /
> `OPENCODE_CONFIG_CONTENT` and no worker runtime is spawned via opencode.
> The probes stay on disk as CI-stable observations of opencode itself, not
> engine-contract tests. E3 (`DSF_HOME` symlink hygiene) remains Engine
> behavior; ADR-0011 (ticket 13) rewrites this section end to end.

- **E1 — `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` skill discovery**: a worker spawned by the Dispatch Primitive with `OPENCODE_CONFIG_DIR` set must enumerate the six DSF runtime skills (`triage`, `refine`, `implement`, `review`, `verify`, `merge`) in its `available skills` surface. If the probe fails, the design pivots to inline `SKILL.md` bodies in `promptArgs` at dispatch time.

- **E2 — `OPENCODE_CONFIG_CONTENT` precedence pinning**: even when the Target carries planted `.opencode/agents/dsf-*.md` and `.opencode/skills/<dsf-name>/SKILL.md` (which would otherwise shadow the Harness's definitions), the engine's per-spawn `OPENCODE_CONFIG_CONTENT` carrying the DSF role's permission block overrides the project-side file and pins the runtime permission surface to the Harness's contract. If the probe fails, the Dispatch Primitive must rely on env-var overrides only and stop trusting project-side `.opencode/agents/dsf-*.md`.

- **E3 — `DSF_HOME` symlink hygiene via `realpathSync`**: `DSF_HOME` is computed once at engine startup from `bin/dsf.ts`'s `import.meta.url`, then `realpathSync`'d so symlinked installs (e.g. a shared `~/.dsf` pointing at one checkout, or `npm link`-style setups) resolve cleanly. If the probe fails, the engine must `realpathSync` `DSF_HOME` at startup before any path lookup walks it.

- **E4 — no cwd-relative opencode state**: a worker run by the Dispatch Primitive has the Target as its cwd; if opencode writes session state, snapshots, or any internal data cwd-relative, those files leak into the Target. The probe runs `opencode run --dir=<empty-tmp>` and asserts `find <empty-tmp> -newer <marker>` returns nothing new after the run. The test fails closed with the explicit mitigation message: drive opencode via `OPENCODE_DATA_DIR` (or equivalent) to a global data dir, or refuse non-tmp working trees. T06 cannot land while this test fails; the gate is explicit in T06's blocker list.

## Considered options

- *Keep ADR-0001's per-project copy-paste distribution* — rejected: drift accumulates, every DSF release requires a re-copy on every Target, and the per-Target `bin/`, `lib/` were a maintenance burden. The harness flow collapses this to a one-time-per-machine install.

- *Global opencode config (`~/.config/opencode/...`)* — rejected: leaks DSF into projects that don't want it and complicates the cross-contamination boundary. The Harness ships its config via `OPENCODE_CONFIG_DIR`, scoped per spawn, so projects that don't want DSF see nothing.

- *npm package + post-install script* — rejected: opencode reads agents from disk, not registries; introduces a dependency layer; the Harness flow stays on a plain `git clone` + `npm install`.

- *Single-install Harness + per-target scaffold* — chosen: drift evaporates for `agents/`, `skills/`, `bin/`, `lib/`; one-place upgrade; per-target scaffold refresh is plain text; the Harness's per-role permission contract pins the runtime surface even when a Target carries a planted shadow (E2).

## Consequences

- Upstream projects no longer accumulate DSF-version drift. `bin/`, `lib/`, `agents/`, `skills/` live in one place (the Harness) and one place upgrades. The Scaffold is plain text the Target commits; a fresh `git clone` of a Target + `dsf tui --scaffold` is a complete bootstrap.

- The DSF repo is no longer "imported" into other repos; the Harness is a separate one-way dependency. The Target only carries the per-target docs surface.

- `DSF_HOME` is the single resolved anchor for every Engine-internal path lookup. `process.cwd()` is no longer the source of truth for role-prompt lookup, opencode config dir, or the skills directory; it survives only as the default value of `--repo` for verbs that accept it (T08).

- The four opencode-integration acceptance conditions (E1–E4) are CI-stable bootstrap probes under `tests/harness-bootstrap/`. They are not unit-test regressions — a failing probe is a design lock-in failure and the failure message names the pivot.

- Existing ADR-0001 follows the existing `ADR-0002 → ADR-0007` supersession precedent: `ADR-0001`'s status header is updated to `superseded by ADR-0009`.

- For DSF development inside the Harness repo, dogfooding is now legal: `--repo=<DSF_HOME>` succeeds at `boot-check` (the previous `self-hosting` refusal code is retired, since `--repo=<DSF_HOME>` pins identity). The Harness's own source repo runs through the same `dsf` verbs as any other Target.
