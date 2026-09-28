Status: ready-for-agent

# DSF as a single-install harness with per-target scaffold

## Problem Statement

DSF today is a copy-pasted bundle. To use DSF in any new project, the adopter runs four manual commands: scaffold the matt-pocock engineering-skill config, copy the agent prompts into the project's opencode config, copy the engine sources and runtime, and edit `package.json` to wire `tsx`/`zod` and an `npm run dsf` script. Three concrete pains follow from that distribution model:

1. **Drift across DSF versions.** Every target repo accumulates its own copy of `bin/`, `lib/`, `agents/`, `skills/`, and `package.json` edits. Upgrading DSF means re-copying; in practice, repositories drift. ADR-0001 names this as an explicit, accepted consequence for v0 — but it is the bug the user is now asking us to close.
2. **The engine is bound to one workspace at a time.** `dsf` reads its `.scratch/`, role prompts, and `dsf.opencodeBin` from `process.cwd()`. Driving multiple repositories from a single machine requires `cd`'ing between them; you cannot ask "what's open in <other-repo>?" without leaving your current repo. The single-machine factory — Machinist's "one clone, any repo" shape — does not exist.
3. **Target repos wear DSF internals they never read.** A target repo that adopts DSF carries `bin/dsf.ts`, `lib/`, `agents/dsf-*.md`, `.opencode/skills/<name>/SKILL.md`, and a customised `package.json`. None of those files is load-bearing for the target repo itself; they're DSF's implementation leaking onto disk. Engineers using matt-pocock engineering skills in the repo only need the *configuration* those skills read (`docs/agents/*` and an `## Agent skills` block in `AGENTS.md`) — not DSF's running code.

The user wants a Machinist-style distribution: DSF cloned once on a laptop or factory machine, invoked against any repo by path, with no DSF implementation files copied into the target.

## Solution

A single-install DSF **harness** — `DSF_HOME` — that drives any **target repo** by path. The harness is the DSF engine (`bin/dsf.ts` + `lib/`) plus the six DSF-runtime skill prompts (triage, refine, implement, review, verify, merge) plus the two DSF-shipped skill forks (setup-matt-pocock-skills, to-tickets), all under one resolved install root. Adopters run `dsf <verb> --repo=<path>` from anywhere. The target repo receives *only* the matt-pocock engineering-skill configuration it already needs (`docs/agents/{issue-tracker,triage-labels,domain}.md` and the `## Agent skills` block in `AGENTS.md`) — written once by `dsf scaffold --repo=<path>` — and no DSF internals.

The architectural commitments this solution makes:

1. **Harness anchors to its own install root.** `DSF_HOME` is derived from `bin/dsf.ts`'s `import.meta.url`, run through `realpathSync` (so symlinked installs resolve cleanly), and used as the single authority for role prompts, runtime skills, and the opencode config directory. The engine never inspects the target repo for its own internals.
2. **Workers discover DSF agents and skills via `OPENCODE_CONFIG_DIR`.** Each `opencode run` subprocess spawned by the dispatch primitive receives `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode`, layering DSF's agents and skills over the user's normal global opencode config (auth and providers stay where they are). No copy into the target, no write into the user's global config.
3. **Tickets live in the target repo at `.scratch/<feature>/...`.** The Mirror, audit, and spec are work product that should travel with the code so humans review them through the target's git tooling. The harness writes them; the engine owns the canonical state; the files live in the repo.
4. **Per-target scaffold, harness-owned agents and skills.** The target repo keeps a four-file config surface so the matt-pocock engineering skills (`triage`, `implement`, `code-review`, `to-spec`, `to-tickets`, `refine`, `tdd`, `grilling`, `domain-modeling`, etc.) work for engineers there. DSF's six role agents and six runtime skills never touch the target.
5. **Every verb accepts `--repo=<path>`.** A new top-level verb `dsf tui` wraps `opencode` in the target's git toplevel with the harness env exported, so engineers grill and correct inside the target without losing the convention that the harness owns agents and skills. A Machinist-shaped `dsf run --prompt=` one-shot drives a brand-new feature from raw prompt to its first human gate.
6. **Self-hosting becomes legal.** `dsf run --repo=<DSF_HOME>` is permitted; the explicit `--repo` arg pins identity and removes the historical ambiguity the copy-paste model created.

State stays where humans look; DSF's running parts stay out of the way.

## User Stories

### Boot, install, and `DSF_HOME`

1. As an adopter, I want to clone the DSF repo once and run a single `dsf init` against it, so that I do not edit any system-wide config by hand.
2. As an adopter, I want `dsf init` to resolve `DSF_HOME` from the install's own script location (`bin/dsf.ts`), not from `process.cwd()`, so that I can install the harness anywhere and still invoke `dsf` from elsewhere.
3. As an adopter, I want the install script to `realpathSync` `DSF_HOME` at startup, so that symlinked clones (e.g. a shared `~/.dsf` pointing at one checkout) resolve cleanly under path-mismatched env vars.
4. As an adopter, I want the harness's `bin/dsf.ts` reachable from any shell as a plain `dsf` command, so that I do not `cd` into the DSF checkout to use it (npm-style global install).
5. As an adopter, I want dependencies (`tsx`, `zod`, and the opencode client) installed once in the harness and never duplicated in target repos, so that an upgrade is a one-place change.
6. As an adopter, I want OpenCode's auth and provider configuration to remain where it already lives (`~/.config/opencode/opencode.json`, `~/.local/share/opencode/auth.json`), so that installing the harness does not touch user credentials.
7. As an adopter, I want the harness to ship with a single fixed OpenCode config directory shape (`<DSF_HOME>/.opencode/{agents,skills}/...`) so that the dispatch primitive resolves DSF agents and skills through one ambient variable.

### CLI ergonomics: `--repo` and `dsf tui`

8. As an adopter, I want every existing verb (`status`, `pending`, `dispatch`, `answer-gate`, `resume`, `intake`, `tickets`, `ticket`, `audit`, `boot-check`) to accept `--repo=<path>`, so that the harness speaks the target's language consistently.
9. As an adopter, I want a verb that takes only `--repo` (omitted means: git toplevel of the current directory, refusing with `not_in_git_repo` if cwd is not in a git worktree), so that sitting in a target repo feels like sitting in any other workspace.
10. As an adopter, I want a new top-level verb `dsf tui` that wraps `opencode` (or `opencode tui`) in the target's git toplevel with `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` exported, so that I can grill, ask, and correct inside the target without leaving it.
11. As an adopter, I want `dsf tui` to never touch `.scratch/`, so that the canonical ticket state and audit log remain engine-only writes.
12. As an adopter, I want a Machinist-style one-shot `dsf run --prompt=<file-or-string>` that intakes the prompt into a new feature and drives the workflow to the first human gate, so that one command covers the common case.
13. As an engineer, I want `dsf tui` to refuse cleanly when cwd is not a git worktree, so that I cannot accidentally start an opencode TUI with no target.
14. As an engineer, I want subdirectory-of-monorepo invocation to resolve to the worktree toplevel (where `.scratch/` lives), not the package directory, so that monorepos use the convention without surprise.
15. As an adopter, I want `dsf tui --scaffold` to run the `dsf scaffold` verb and then drop into the TUI, so that first-time use of a target is one command.
16. As an adopter, I want `dsf scaffold --repo=<path>` to be idempotent: re-runs detect the four already-present files and skip them, so that running it twice does not clobber.
17. As an adopter, I want `dsf scaffold` to print one `wrote: ...` or `skipped: ...` line per file, so that I can see what it did.

### Per-target scaffold for matt-pocock compatibility

18. As an adopter, I want the target repo to receive exactly four files from DSF — `AGENTS.md` (with `## Agent skills` block), `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md` — so that the matt-pocock engineering skills (`triage`, `implement`, `refine`, `code-review`, `to-spec`, `to-tickets`, `tdd`, `domain-modeling`, etc.) work there.
19. As an adopter, I want those four scaffold files to be plain text with no DSF internals (no agents, no skills, no `bin/`, no `lib/`, no `package.json` edits), so that the target stays add-free apart from a small documentation surface.
20. As an adopter, I want DSF's six role agents and six runtime skills to remain in `<DSF_HOME>/.opencode/{agents,skills}/` and to *not* be planted into the target's `.opencode/{agents,skills}/`, so that there is no per-target copy that could drift.
21. As an adopter, I want `dsf scaffold` to detect — and refuse with `shadowed_by_project_opencode` — any pre-existing files at `.opencode/agents/dsf-*.md` or `.opencode/skills/{triage,refine,implement,review,verify,merge}/` inside the target, so that precedence shadowing cannot silently break the workflow.
22. As an adopter, I want the scaffold to follow the matt-pocock `setup-matt-pocock-skills` rules: prefer `AGENTS.md` for editing but switch to `CLAUDE.md` if that exists, never create one when the other exists, update the `## Agent skills` block in place, so that the convention is preserved.
23. As an adopter, I want the `triage-labels.md` file to be the DSF fork's mapping (the five upstream role labels onto the DSF triage-phase states), so that matt-pocock's `triage` skill labels issues in terms the DSF state machine accepts.

### Dispatch and the harness env (E1–E4)

24. As a DSF maintainer, I want the dispatch primitive to spawn each worker with `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode`, so that opencode sees DSF's agents and skills regardless of the worker's CWD.
25. As a DSF maintainer, I want the dispatch primitive to spawn each worker with `--auto`, so that the engine runs unattended (no opencode prompt for unhandled permissions during a dispatch).
26. As a DSF maintainer, I want each spawned worker's permission surface to be tight enough that `--auto` is non-interactive-safe — every DSF subagent's `bash`/`edit` frontmatter must use object-syntax granular rules (`bash: { "*": "ask", "git *": "allow", "git push *": "deny", ... }`), so that `--auto` lets only the named commands through and refuses the rest.
27. As a DSF maintainer, I want the dispatch primitive to also pass an `OPENCODE_PERMISSION` inline override per spawn that flips the two opencode defaults `external_directory` and `doom_loop` from `ask` to `allow`, so that legitimate worker behaviour (re-reading a test file, re-running the same command) doesn't trip a prompt.
28. As a DSF maintainer, I want the dispatch primitive to pass an `OPENCODE_CONFIG_CONTENT` override pinning DSF's per-role permission blocks, so that a stray `.opencode/agents/dsf-*.md` in the target cannot shadow the harness's permission contract.
29. As a DSF maintainer, I want role-prompt lookup to walk up from `<DSF_HOME>` (after `realpathSync`) rather than `process.cwd()`, so that workers running in any target still find DSF's role prompts.
30. As a DSF maintainer, I want to verify, before locking the design, that `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` causes opencode's skill tool to list `<DSF_HOME>/.opencode/skills/<name>/SKILL.md` for the running worker (acceptance condition **E1**), so that the fallback can be planned in advance if opencode does not scan that location.
31. As a DSF maintainer, I want the fallback if E1 fails: the dispatch primitive inlines each `SKILL.md`'s content into the rendered role prompt's `promptArgs` block at dispatch time, so that worker prompts can read the skill bodies with no `OPENCODE_CONFIG_DIR` dependency (acceptance condition **E1**).
32. As a DSF maintainer, I want a `tests/harness-bootstrap/` module to prove E1, so that the fallback decision is empirical rather than documentary.
33. As a DSF maintainer, I want to verify before locking that the opencode precedence order puts `OPENCODE_CONFIG_DIR` after the project's `.opencode/` directory (acceptance condition **E2**), so that the `OPENCODE_CONFIG_CONTENT` escape hatch for permission pinning is sufficient if a target does carry `dsf-*.md` files.
34. As a DSF maintainer, I want a probe to confirm `opencode run --dir=<target>` writes no cwd-relative state (sessions, snapshots, internal git data) into the target (acceptance condition **E4**), so that the "no files in the target" promise holds.
35. As a DSF maintainer, I want the E4 probe to fail closed with an explicit mitigation instruction if opencode does leak cwd-relative state, so that the issue is surfaced before any rollout.
36. As a DSF maintainer, I want the dispatch primitive to write a one-line engine-shell log per spawn (binary resolved, env vars injected, role, timeout), so that humans can audit worker invocations from the engine stdout.

### Human gates and `dsf run --prompt`

37. As an adopter, I want the two DSF human gates (refinement approval at `spec-awaiting-human` and merge decision at `awaiting-human-decision`) to remain drivable through `dsf answer-gate --decision=<one of …>` from any directory, so that the workflow is AFK between gates.
38. As an adopter, I want `dsf run --prompt` to integrate with the existing intake pipeline, so that a raw prompt enters the canonical `needs-triage` state through the same path that `dsf intake` produces.
39. As an adopter, I want `dsf run --prompt` to compose intake + the resume loop and stop at the first human gate, so that one command covers the "give me this feature" case.
40. As a DSF maintainer, I want every dispatched worker to emit a `rejection` audit event on failure rather than crashing the engine, so that the workflow can be inspected and re-driven via `dsf resume <NN>`.

### Self-hosting

41. As a DSF maintainer, I want to run `dsf run --repo=<DSF_HOME>` (and `dsf tui`, `dsf dispatch`, etc.) against the DSF clone itself, so that DSF develops DSF (dogfooding) and the prior `self-hosting` refusal disappears.
42. As a DSF maintainer, I want the explicit `--repo=<path>` argument to be the identity pin for "am I running DSF on myself?", so that the question reduces to "did the human pass `--repo=<DSF_HOME>`?" and never to a heuristic.

### Migration, documentation, and ADRs

43. As an adopter, I want a one-line migration hint in the README for repositories carrying stale copies from ADR-0001, so that cleanup is discoverable without breaking existing workflows.
44. As an adopter, I want the README to replace the four-step copy-paste adopter flow with the one-time-per-machine + per-target flow (`dsf init`, `dsf tui --scaffold`, `dsf run --prompt`), so that the install story matches the new model.
45. As an adopter, I want `CONTEXT.md` to gain four new terms: **Harness** (the single-machine DSF install), **Target repo** (the repository the harness works against), **DSF_HOME** (the resolved install root anchored to `bin/dsf.ts`), and **Scaffold** (the per-target docs surface written by `dsf scaffold`).
46. As an adopter, I want the existing "Factory" glossary entry rewritten from "the per-project copy-pasted bundle" to "the harness pointed at a target repo", so that the glossary tracks the architecture.
47. As a DSF maintainer, I want ADR-0009 to record the distribution change (single-install harness; per-target scaffold; the four acceptance conditions; supersession of ADR-0001), so that the rationale and the locked-in verification steps survive.
48. As a DSF maintainer, I want ADR-0001 updated to `superseded by ADR-0009`, so that anyone reading the old decision gets a pointer to its successor (mirrors the existing ADR-0002 → ADR-0007 precedent).
49. As a DSF maintainer, I want the smoke test rewritten as the v0 acceptance for the harness flow: on a fresh `git clone` of an upstream project, with DSF installed once on the factory machine, `dsf run --prompt` drives one ticket from `needs-triage` to `done` through all six Sub-agents and both human gates, with the same `## Audit` completeness guarantee as today.
50. As a DSF maintainer, I want the existing v0 acceptance criterion rewritten in `CONTEXT.md` and `tests/smoke/README.md`, so that the source of truth matches the harness flow.

### `dsf setup` (ticket 17)

51. As an adopter, I want a top-level `dsf setup` verb that launches the `setup-matt-pocock-skills` skill in the target repo's opencode TUI (interactive default), so that the per-target docs surface is one command away without leaving the target.
52. As an adopter, I want `dsf setup` to mirror `dsf tui`'s wiring exactly: `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode`, `OPENCODE_PERMISSION` set, `cwd=<target's git-toplevel>`, exit code matches opencode's — so that the interactive flow is identical to a manual TUI launch.
53. As an adopter, I want `dsf setup` to refuse with `SETUP_NOT_INTERACTIVE` from a non-TTY unless `--non-interactive` is passed, so that piped/CI invocations don't hang on stdin.
54. As a CI author, I want `--non-interactive --tracker=<github|gitlab|local|other> --labels=keep --layout=<single|multi> [--tracker-desc="..."] [--force] [--dry-run]` to write the same four scaffold files the skill would write, so scripted onboarding is one command.
55. As a CI author, I want `--labels=override` to be refused in non-interactive mode (the override path is genuinely interactive), so that the verb never silently drops overrides — the human must use the TUI.
56. As an adopter, I want `dsf setup --non-interactive` to create `AGENTS.md` by default when neither `CLAUDE.md` nor `AGENTS.md` exists (matching the upstream skill's preference order), and to honor `--agent-file=claude` when I want the alternative, so non-interactive onboarding is self-contained — no human-authored agent file prerequisite.
57. As an adopter, I want `dsf setup` to refuse with `SETUP_TEMPLATES_NOT_FOUND` if the seed templates aren't at `${DSF_HOME}/skills/setup-matt-pocock-skills/`, so bundle defects surface immediately rather than producing partial writes.
58. As an adopter, I want `dsf setup` to merge the `## Agent skills` block into the existing `AGENTS.md` (or `CLAUDE.md`) without refusing on existing-file collisions, so that running it twice is idempotent on the agent file but still refuses on `docs/agents/*.md` collisions without `--force`.

### `dsf setup` refinements (ticket 18)

59. As a CI author, I want `--agent-file=<claude|agents>` to default to `agents` and refuse with `SETUP_AGENT_FILE_INVALID` on any other value, so the flag is explicit but optional.
60. As a CI author, I want the verb to refuse with `SETUP_AGENT_FILE_WRITE_FAILED` when the agent-file write itself fails (read-only existing file, unwritable parent), and to refuse BEFORE writing any `docs/agents/*.md` file, so the verb's atomicity guarantee holds even on filesystem errors.

## Implementation Decisions

1. **CLI surface is the single primary test seam.** Every acceptance test invokes `dsf <verb> --repo=<path>` as a black-box subprocess and asserts on stdout / stderr / exit code plus the resulting ticket file state. No new test seam is introduced for engine behaviour. The four opencode-integration acceptance conditions (E1–E4 below) require a small auxiliary test surface at the opencode boundary — the only seam addition, driven by the fact that opencode's behaviour under `OPENCODE_CONFIG_DIR` is external-system behaviour, not engine behaviour.

2. **`DSF_HOME` resolution.** `DSF_HOME` is computed once at engine startup as the directory containing `bin/dsf.ts`, expanded from `import.meta.url`, run through `realpathSync`. It anchors role-prompt lookup, the new `OPENCODE_CONFIG_DIR` value, and the `--repo` defaulting fallback. `process.cwd()` is no longer used as an anchor for engine internals; the only place `process.cwd()` retains meaning is as the default value of `--repo` when the flag is omitted.

3. **`--repo` flag and defaulting.** Every verb accepts `--repo=<path>`. When omitted, the verb resolves `process.cwd()` through `git-toplevel` to the worktree root. If `git rev-parse --show-toplevel` returns null, the verb refuses with `not_in_git_repo` and exits non-zero; no silent fall-through to cwd.

4. **Per-verb refactor.** The read-only verbs (status, pending, tickets, ticket, audit), the write verbs (dispatch, answer-gate, resume, intake, boot-check), and the new verbs (scaffold, tui, run) follow the existing verb registry pattern: each is a `handle(args) → Promise<exitCode>` function registered in `route`. Existing verbs gain a `--repo` arg path; their bodies change only where they read or resolve the target.

5. **Dispatch primitive changes.** The dispatch primitive acquires three new per-spawn environment variables and one new CLI flag passed to `opencode run`:
   - `--auto` (so the spawned worker is non-interactive).
   - `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` (so the worker sees DSF agents and skills).
   - `OPENCODE_PERMISSION` (an inline JSON that flips `external_directory` and `doom_loop` to `allow`).
   - `OPENCODE_CONFIG_CONTENT` (an inline JSON carrying the per-role permission block of the DSF role being dispatched — pins it even if the target carries `.opencode/agents/dsf-*.md`).

   Role-prompt lookup swaps its anchor from `process.cwd()` to `DSF_HOME`. Otherwise the dispatch primitive's signature and error surface are unchanged.

6. **Agent frontmatter audit.** Each of the six role agent files (`triage`, `refine`, `implement`, `review`, `verify`, `merge`) is reviewed once before the harness launches, and each tool key is moved to object-syntax granular rules compatible with `--auto`. Triage, which is already read-only (`read/glob/grep: allow; edit/write/bash/task/webfetch/websearch: deny`), needs no change. Implement and Merge, which carry `bash: allow`, become explicit allow-lists per command pattern. The audit pass is recorded in the implementation PR; no per-dispatch audit trail is needed thereafter.

7. **Opencode binary resolution.** `OPENCODE_BIN` env var → harness's `dsf.opencodeBin` config field (if defined) → `which opencode` → typed `OPENCODE_BIN_NOT_FOUND` refusal. The harness's `package.json` no longer needs `dsf.opencodeBin` once the install is global — `which opencode` (or `OPENCODE_BIN`) is sufficient.

8. **`dsf scaffold` verb.** `scaffold` (idempotent) runs an adapted form of the DSF fork of `setup-matt-pocock-skills` against the target: it writes `AGENTS.md` (or `CLAUDE.md`) with the `## Agent skills` block in place, and the four `docs/agents/*` files. It does *not* copy `agents/`, `skills/`, `bin/`, `lib/`, or modify `package.json`. It *does* probe the target for shadowing collisions (decision 21 in the user story) and bails with `shadowed_by_project_opencode` if any of the trigger files exist.

9. **`dsf tui` verb.** `tui` spawns `opencode` (or `opencode tui`) with `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, and `cwd=<DSF_HOME_target_toplevel>`. It performs no `touch`, no write, no audit append. It exits 0 on opencode returning, non-zero on `not_in_git_repo` (resolved before spawn). The verb name `dsf tui` is the implementation choice over `dsf opencode`: it is shorter, matches opencode's own CLI vocabulary, and avoids collision with `dsf run --prompt`.

10. **`dsf run --prompt` verb.** `run` composes two existing pieces: the intake pipeline (so the prompt enters `needs-triage` through `intake`) plus a `resume`-driven dispatch loop that stops at the first human gate. Output is the same line-delimited JSON the existing verbs produce; the verb exits 0 on a clean gate-stop, non-zero on intake refusal.

11. **`boot-check` adjustments.** `missing-scaffold` is dropped (the `## Agent skills` block is documentation, not load-bearing for the engine). `tracker_unconfigured` is kept (the engine still needs the tracker kind to resolve ticket paths and remote mirrors). `self-hosting` is dropped (the explicit `--repo` arg pins identity; nothing stands in the way of dogfooding).

12. **Precedence-shadow mitigations.** Three coordinated protections against a target carrying `.opencode/agents/dsf-*.md` or matching skill names:
   - `dsf scaffold` probes and refuses with `shadowed_by_project_opencode` if such files exist.
   - `dsf scaffold` prints a one-line note: "keep target `.opencode/skills/{triage,refine,implement,review,verify,merge}` empty — DSF runtime skills come from the harness via `OPENCODE_CONFIG_DIR`".
   - The dispatch primitive pins per-role permissions via `OPENCODE_CONFIG_CONTENT` regardless of target shadowing, so a stray `.opencode/agents/dsf-*.md` cannot redefine a permission boundary. A unit assertion in `tests/harness-bootstrap/` proves this.

13. **E1 — `OPENCODE_CONFIG_DIR` skill discovery probe.** At implementation start, a bootstrap test (`tests/harness-bootstrap/e1-skills-via-config-dir.test.ts`) spawns `opencode run --agent dsf-triage --dir=<empty-tmp> --prompt "list available skills"`, captures stdout, and asserts the response enumerates the six DSF runtime skills. If it does, the design is locked. If it does not, the fallback takes effect: `dispatch.ts:renderPrompt` gains a per-spawn switch that inlines each SKILL.md's body into the `promptArgs` block at render time, bypassing directory discovery entirely.

14. **E2 — Precedence-probe.** A bootstrap test creates a fixture target with `agents/dsf-triage.md` and `skills/triage/SKILL.md` planted in `.opencode/`, runs the dispatch primitive against it with the harness-side `OPENCODE_CONFIG_DIR` set, and asserts that the harness's per-role permission block (carried in `OPENCODE_CONFIG_CONTENT`) overrides the project-side file. If it does not, additional permission-pinning or content overrides are added; the fallback chain becomes the locked design.

15. **E3 — symlink hygiene.** `findPackageRoot` (or its successor equivalent) `realpathSync`'s the anchor directory once at startup. A unit test in `tests/harness-bootstrap/e3-symlink.test.ts` proves the symlinked-install path resolves to the same `DSF_HOME` as the canonical install path under all four E1/E2/E3/E4 probes.

16. **E4 — opencode cwd-relative state probe.** A bootstrap test runs `opencode run --dir=<empty-tmp> --prompt "noop"` and an `opencode serve` smoke run, then `find <tmp> -newer <marker>` for any new files. If anything materializes in the target, the test fails closed with an explicit mitigation instruction (likely: drive opencode's data directory through env, or refuse non-tmp working trees). The locked design accepts that this probe might fail and fall back to the mitigation.

17. **Smoke-test rewrite.** The v0 acceptance criterion becomes: on a fresh `git clone` of an upstream project, with DSF installed once on the factory machine, `dsf run --prompt` drives one ticket from `needs-triage` to `done` through all six Sub-agents and both human gates, and the final ticket must carry a complete, valid `## Audit` history. The smoke-test driver is rewritten to spawn `dsf` against a bare tmp repo (no `.opencode/` copy), with the canned-envelope replay driver standing in for the LLM via `OPENCODE_BIN`. `tests/smoke/README.md` and the v0 acceptance line in `CONTEXT.md` are updated together.

18. **README rewrite.** Step 1 (run prerequisite skills in the target), step 2 (init factory for the new repo — copy bundle, edit `package.json`), and step 3 (run factory) collapse into: one-time `git clone` + `npm install` + `dsf init` on the factory machine, plus per-target `dsf tui --scaffold` (or `dsf scaffold`) and `dsf run --prompt`. The bundle-copy section disappears entirely. The "DSF's own repo refuses to run the factory on itself" note is removed.

19. **Glossary entries.** `CONTEXT.md` gains **Harness**, **Target repo**, **DSF_HOME**, **Scaffold**; the existing **Factory** entry is reframed. The four ADR edits (`ADR-0009` new; `ADR-0001` superseded) and the README / smoke-test / smoke-acceptance-line rewrites ship in one PR.

20. **ADR disposition.** `ADR-0009` (proposed title: "DSF as a single-install harness") supersedes `ADR-0001` (which is updated to `superseded by ADR-0009` — same pattern as the existing `ADR-0002` → `ADR-0007` transition). The four opencode-integration acceptance conditions (E1–E4) are recorded in `ADR-0009`'s "Consequences" section so that any future installer reading the ADR can re-validate them before merging changes.

21. **Triage vocabulary unchanged.** The five upstream matt-pocock triage roles in `**Status:**` lines (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) and the DSF-fork mapping in `docs/agents/triage-labels.md` continue to define the triaging surface. This spec does not introduce or rename any of those roles.

22. **Opencode session state — explicit non-goal.** This spec does not attempt to model opencode session/snapshot storage. The E4 bootstrap probe is the only mechanism intended to *prove* that nothing leaks into the target. If a leak is found, the mitigation is described in `ADR-0009`'s consequences and resolved in a follow-up spec; the harness flow itself does not block on it.

## Testing Decisions

A good test asserts on external behaviour at the CLI surface and rejects private-function assertions or in-`engine/` mocks. For this spec, the **primary seam is the existing `dsf` CLI surface**: every acceptance test invokes `tsx bin/dsf.ts <verb> --repo=<path>` in a subprocess and asserts on stdout / stderr / exit code plus the resulting ticket file. The auxiliary test surface is the opencode boundary (decisions 13–16), driven by the fact that opencode's behaviour under the new env vars is external-system behaviour, not engine behaviour.

**Acceptance (primary seam):**

| Module / behaviour | Driver |
|---|---|
| `dsf init` (resolves `DSF_HOME`, writes harness config) | `tests/harness/init.test.ts` — exec `dsf init` against an empty `tmpdir`, assert `~/.dsf/config.toml` exists and references the resolved install root. |
| `dsf tui --repo=<tmp>` (env injection, exit semantics) | `tests/harness/tui.test.ts` — exec `dsf tui --repo=<bare-tmp>` with a mock `OPENCODE_BIN` that prints the env and exits; assert the expected env vars (`OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, `cwd`) are present, and the verb exits 0. |
| `dsf scaffold --repo=<tmp>` (idempotency, shadowing refusal) | `tests/harness/scaffold.test.ts` — (a) run against a fresh tmp; assert the four scaffold files exist. (b) run again; assert idempotency (no overwrites, identical checksum). (c) plant `dsf-triage.md` and `triage/SKILL.md`; assert `shadowed_by_project_opencode`. |
| `dsf run --prompt=<file> --repo=<bare-tmp>` (full flow) | `tests/smoke/full-workflow-smoke.test.ts` (rewritten) — replay driver + canned envelopes drives one ticket from `needs-triage` to `done` through all six Sub-agents and both human gates; verify the v0 acceptance line (complete valid `## Audit` history). |
| `--repo` defaulting / `not_in_git_repo` | `tests/harness/repo-defaulting.test.ts` — exec every verb in a non-git tmp; assert typed refusal + non-zero exit; exec a verb from inside a git-worktree tmp; assert resolution to the worktree toplevel. |
| `dsf boot-check` (scaffold dropped, tracker kept) | `tests/harness/boot-check.test.ts` — assert `tracker_unconfigured` still refuses; assert `missing-scaffold` no longer refuses; assert `self-hosting` no longer refuses. |
| Self-hosting (dogfooding) | `tests/harness/self-host.test.ts` — exec `dsf run --repo=<DSF_HOME> --prompt="…"` against the DSF clone itself (against a non-self ticket fixture) and assert it produces a valid ticket. |
| `OPENCODE_CONFIG_CONTENT` pinning under shadowing | decision 14 driver — covered as part of E2 in `tests/harness-bootstrap/`. |

**Internal unit tests (allowed, not canonical):**

| Module | Test file |
|---|---|
| `engine/dispatch.ts` (provider resolution, env injection, role-prompt lookup from `DSF_HOME`) | `tests/engine/dispatch.test.ts` — augmented. |
| `engine/spawn.ts` (idle timeout, env pass-through) | `tests/engine/spawn.test.ts` — augmented with env-pass-through cases. |
| `engine/router.ts` (`--repo` parsing + defaulting) | `tests/engine/router.test.ts` — augmented. |
| `boot-check` (refusal set update) | `tests/boot-check.test.ts` — augmented. |

**Opencode-boundary bootstrap probes (auxiliary seam):**

| Acceptance condition | Driver |
|---|---|
| **E1** — `OPENCODE_CONFIG_DIR` skill discovery | `tests/harness-bootstrap/e1-skills-via-config-dir.test.ts` — spawn `opencode run --agent dsf-triage …` with the env set; assert the six DSF runtime skills are listed in the worker's available-skills response. |
| **E2** — precedence-probe (custom dir wins per-role permissions against project shadow) | `tests/harness-bootstrap/e2-precedence.test.ts` — fixture target with `agents/dsf-triage.md` planted; assert `OPENCODE_CONFIG_CONTENT`-pinned permission block is the runtime one. |
| **E3** — symlink hygiene | `tests/harness-bootstrap/e3-symlink.test.ts` — symlinked `DSF_HOME` resolves identically under E1 and E2. |
| **E4** — opencode writes nothing in `cwd` | `tests/harness-bootstrap/e4-no-state-leak.test.ts` — run `opencode run --dir=<tmp>` followed by `find <tmp> -newer <marker>`; assert empty (else fail closed). |

**Prior art:**
- `tests/smoke/full-workflow-smoke.test.ts` (existing) — the canonical end-to-end test; preserved in spirit, rewritten to drive the harness flow.
- `tests/engine/replay.test.ts` (existing) — the canned-envelope replay driver is reused as the LLM stand-in for the harness smoke.
- `tests/engine/dispatch.test.ts`, `tests/engine/spawn.test.ts` (existing) — internal unit tests for the dispatch primitive; expanded to cover the new env vars.
- `lib/boot-check.test.ts` (existing) — refusal-code expectations; updated to match the `missing-scaffold` / `self-hosting` retirement.

## Out of Scope

- **Cleaning up existing ADR-0001 copy-paste adopters.** A one-line migration hint in `README.md` is the only action; no automatic migration, no deprecation warning, no sunset date.
- **Worktrees, retry policy, parallel dispatch.** All carried over from ADR-0003 / ADR-0005 unchanged.
- **Second agent provider.** `lib/engine/providers/opencode.ts` remains the only provider; the abstraction is unchanged.
- **`opencode serve` / `--attach` long-lived mode.** Fresh subprocess per dispatch carries over from the engine-inversion precedent.
- **Web UI / TUI for the `dsf` CLI itself.** CLI-only verb surface; `dsf tui` is a wrapper around the *opencode* TUI, not a DSF-native UI.
- **Audit-schema extensions.** Dispatch lifecycle telemetry still goes to the engine's stdout logger, not `## Audit`, per the engine-inversion precedent.
- **Sandboxing.** DSF runs on the host filesystem; no Docker / Podman / Vercel abstraction.
- **Remote tracker kinds beyond `Local Markdown`.** Carried over from ADR-0006 / Q7: deferred until a real remote workflow exercises the code; the engine and provider code do not change.
- **Self-installing via `npm install -g dsf`.** The unlock-the-PATH question is one-time, machine-global. This spec assumes the adopter creates a one-line shim (e.g. a symlink or `npm link`) that exposes `bin/dsf.ts` as `dsf` on `PATH`. The exact global-install mechanism is left as a thin "ship-the-package.json-with-the-right-bin" detail to be settled during implementation.
- **GLOSSARY mass edit.** The four new terms and the "Factory" rewrite are in scope; rewriting every verb-defined term (Worker, Verb, Provider, etc.) is not.

## Further Notes

- **Migration is one PR.** The harness flow is built top-down against the existing CLI surface. Greenfield acceptance tests (`tests/harness/init.test.ts`, `tests/harness/tui.test.ts`, `tests/harness/scaffold.test.ts`, `tests/harness/boot-check.test.ts`, `tests/harness/repo-defaulting.test.ts`, `tests/harness/self-host.test.ts`) land first. The E1–E4 opencode-boundary probes run before any harness code merges — if E4 fails, the harness work pauses pending mitigation. Once E1–E4 are green, the harness verbs (`scaffold`, `tui`, `run`), the dispatch primitive changes (`--auto`, env vars), and the agent frontmatter audit ship together. `ADR-0009` lands alongside. README, `CONTEXT.md` glossary churn, and the smoke-test rewrite land in the same PR. The migration hint for ADR-0001 adopters is the last thing added.
- **Backward compatibility is one release at most.** ADR-0001 is marked superseded; the README and README's PR description guide existing adopters to delete `bin/`, `lib/`, the `package.json` edits, and `.opencode/{agents,skills}/dsf-*` from their target. The harness refuses no behaviour from the old copy-paste flow; adopters opting-in opt-in completely.
- **Verb name choice — `dsf tui`.** Captured because it's a side-decision that the user did not explicitly choose between. Recommendation carried forward; can be revisited in a one-line PR if the opencode-shaped name loses to the descriptive one.
- **Seam confirmation deferred per the to-spec invocation.** The to-spec skill normally pauses to confirm test seams with the user; the user invocation explicitly instructed against interview. The single primary seam (the existing `dsf` CLI surface) and the unavoidable auxiliary seam (opencode integration boundary) are obvious in this context: the CLI surface is already used by `tests/smoke/` and the engine-inversion ADR series; the auxiliary seam exists only because opencode's behaviour under `OPENCODE_CONFIG_DIR` is external-system behaviour that does not live in `lib/`.
- **Open question for implementation:** should `DSF_HOME` be cached at engine startup or computed fresh per spawn? Recommendation: cache once at startup (cheap, predictable, resolves symlinks once). The bootstrap probes E1–E3 specifically assume a cached, `realpathSync`'d anchor.
- **Open question for implementation:** does `dsf tui` honour `--scaffold` only at first invocation, or also as a top-level flag? Recommendation: both — `dsf tui --scaffold` is sugar for "scaffold first, then TUI" and is independent of idempotency. The scaffold verb remains callable directly.
- **Open question for implementation:** how does `dsf tui` survive when the user backgrounds it? Recommendation: not our concern; `opencode` owns the TTY and the user's terminal owns the lifecycle. `dsf tui` returns opencode's exit code.
