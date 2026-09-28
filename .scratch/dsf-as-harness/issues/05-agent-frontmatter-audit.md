# 05: Agent-frontmatter audit for `--auto` non-interactive safety

The dispatch primitive spawns opencode with `--auto`, which auto-approves every action not explicitly denied. The safety net becomes the agent permission frontmatter. Every DSF role agent must use object-syntax granular rules for `bash` and `edit` so that `--auto` lets only the named commands through and denies the rest. Triage is already read-only; implement and merge carry `bash: allow` and must be tightened to per-command rules.

**What to build:** Every DSF role agent's frontmatter is reviewed once. The audit pass is recorded in the PR description as the lock-in step that lets the engine later spawn with `--auto`. Triage, refine, review, and verify stay read-only (reformatted to object syntax for consistency). Implement and merge move to per-command allow-lists; `bash: allow` with no granular rules is forbidden anywhere in the DSF agents.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Every DSF role agent file carries object-syntax permission frontmatter (no plain-string `allow` or `ask` for `bash` / `edit`).
- [ ] Implement's `bash` allow-list permits the tool surface it actually needs (e.g. `git *`, `npm test *`, project-specific runners) and denies everything else.
- [ ] Merge's `bash` allow-list permits the push / open-PR surface (`git *`, `gh pr create *`, `gh pr edit *`); cross-repo push is denied; protected-branch push is denied.
- [ ] Triage / Refine / Review / Verify: read-only tools only; `bash: deny`, `edit: deny`, `write: deny`.
- [ ] All `--auto`-relevant decisions are visible in the diff; no implicit `ask` left in agent files.
- [ ] No behaviour change at this stage — the audit only locks the frontmatter for the upcoming `--auto` enablement in T06.

## Audit
