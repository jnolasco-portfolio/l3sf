# 18: `dsf setup --non-interactive` creates `AGENTS.md` by default

`dsf setup --non-interactive` currently refuses with `SETUP_NO_AGENT_FILE` when neither `CLAUDE.md` nor `AGENTS.md` exists in the target (ticket 17). The upstream matt-pocock `setup-matt-pocock-skills` skill — which `dsf setup`'s interactive path delegates to — handles the same case in its Step 4 ("If neither exists, ask the user which one to create; don't pick for them"). The non-interactive branch can't ask, so it must pick: default to `AGENTS.md` (matching the upstream skill's preference order), with `--agent-file=claude` as the explicit override.

The interactive path is unchanged. The skill continues to ask the human which file to create when neither exists; this ticket only touches the non-interactive branch.

**What to build:** In `dsf setup --non-interactive` mode, when neither `CLAUDE.md` nor `AGENTS.md` exists, the verb creates `AGENTS.md` at the target's git-toplevel (after writing `docs/agents/{issue-tracker,triage-labels,domain}.md`). The `--agent-file=<claude|agents>` flag selects which file to create; default is `agents`. When one of the two files already exists, the verb merges the `## Agent skills` block into it (idempotent) and the `--agent-file` flag is ignored.

**Blocked by:** 17 (the verb exists; this is a follow-on)

**Status:** done

- [x] `dsf setup --non-interactive --tracker=<...> --labels=<...> --layout=<...>` against a target with no `CLAUDE.md` and no `AGENTS.md` creates `AGENTS.md` with the `## Agent skills` block; the three `docs/agents/*.md` files are written as before. Exit 0.
- [x] `dsf setup --non-interactive --agent-file=claude --tracker=<...> --labels=<...> --layout=<...>` against the same target creates `CLAUDE.md` instead of `AGENTS.md`. Exit 0.
- [x] `--agent-file=agents` is the default; the flag is optional. Passing it explicitly behaves identically to omitting it.
- [x] `dsf setup --non-interactive --agent-file=<anything-not-claude-or-agents>` refuses with `SETUP_AGENT_FILE_INVALID` (typed JSON, exit 1); no files written.
- [x] When the agent-file write fails (e.g. read-only filesystem or unwritable parent directory), the verb refuses with `SETUP_AGENT_FILE_WRITE_FAILED`; no other files are written — the verb stays atomic.
- [x] The interactive path is unchanged: from a TTY with no decision flags, the verb still spawns `opencode tui` and the skill's "ask which file" Step 4 runs as before. No `SETUP_NO_AGENT_FILE` refusal in the interactive path either (the skill handles that case).
- [x] `dsf setup --non-interactive` against a target that already carries `AGENTS.md` (or `CLAUDE.md`) merges the `## Agent skills` block into the existing file as before — no behavior change for existing files. The `--agent-file` flag is ignored in this case.
- [x] Tests at the CLI seam cover: default creates `AGENTS.md`; `--agent-file=claude` creates `CLAUDE.md`; `--agent-file=invalid` refuses with `SETUP_AGENT_FILE_INVALID`; write failure refuses with `SETUP_AGENT_FILE_WRITE_FAILED`; existing `AGENTS.md` still merges idempotently.
- [x] `.scratch/dsf-as-harness/spec.md` user story 56 is rewritten: instead of "refuses with `SETUP_NO_AGENT_FILE`" it says "creates `AGENTS.md` by default; `--agent-file=claude` overrides."
- [x] A new user story 59 is added: "`--agent-file=<claude|agents>` defaults to `agents`; invalid values refuse with `SETUP_AGENT_FILE_INVALID`."
- [x] `README.md` no longer hints that the human must create `AGENTS.md` before running `dsf setup --non-interactive` (the verb now creates it).
- [x] No edits to `skills/setup-matt-pocock-skills/SKILL.md` — the skill remains the source of truth, and its "ask which to create" behavior is unchanged.

## Triage Notes

**What we've established so far:**

- Category: `enhancement`. UX fix on the existing `dsf setup` verb, not a bug.
- Current behavior confirmed in `lib/engine/verbs/setup.ts::planWrites` (lines ~87–107): returns `{ refusal: { code: "SETUP_NO_AGENT_FILE" } }` when neither file exists. The fix replaces the refusal with a default-create branch.
- The interactive path is unaffected; the upstream `setup-matt-pocock-skills` skill's Step 4 ("ask which to create") still runs inside `dsf tui` as before.
- No prior rejection in `.out-of-scope/`. No prior implementation to remove.

**For refine:**

- Narrow the write-failure criterion to realistic failure modes: an existing `AGENTS.md` with no write permission, or a parent directory that rejects writes. The current "read-only filesystem" framing is unusual — git worktrees always have a writable root.

## Comments

- 2026-09-27T18:12:48Z — branch `18-dsf-setup-no-agent-file-default` created from `master`; commit 7fa463eb786944bd1efbd323b6235c748d41a55e.
- 2026-09-27T23:35:00Z — closed by `close` skill: commit 7fa463e on branch `18-dsf-setup-no-agent-file-default` merged into `master`. The branch had been left unmerged with all 12 boxes already checked; verified `setup.test.ts` 18/18 and the full suite 1088/0/8 on the merge result before closing.
- 2026-09-28T00:20:00Z — coverage gap found and closed. Criterion 8 claimed the CLI-seam tests cover "existing `AGENTS.md` still merges idempotently". No such test existed; the branch that landed this ticket never wrote one, and `close` gate 6 only checks that boxes are ticked, not that their claims hold. Criterion 7's behavioral claim was verified by hand at the time and is now covered by three tests (merge-into-existing, flag-ignored, idempotent-under-`--force`) on branch `18-setup-merge-coverage-gap`. Each was mutation-checked against `mergeAgentSkillsBlock` and the `agentFile` resolution in `lib/engine/verbs/setup.ts`.

## Audit
