# 09: Merge Sub-agent

**What to build:** A `ready-to-merge` ticket (after explicit human merge approval recorded at `awaiting-human-decision`) is dispatched to the Merge Sub-agent, which validates all merge guards and performs the merge. On success, the ticket transitions to `done` with a `merge_record` appended to `## Audit`. On merge conflict or guard failure, the ticket transitions to `awaiting-human-decision` with the reason recorded.

**Blocked by:** 03 (testable with stub prior Sub-agents)

**Status:** ready-for-agent

- [ ] `agents/dsf-merge.md` exists with prompt + tool allowlist (`read`, `bash`, `glob`, `grep` — only git merge operations; no source edits)
- [ ] `skills/merge/SKILL.md` exists (new; merge-guard validation procedure)
- [ ] Orchestrator dispatches to Merge only on `ready-to-merge` tickets (which require prior explicit human merge approval at `awaiting-human-decision`)
- [ ] Merge validates all guards: target branch correct, approved commit current, human merge approval valid, review approval valid, verification evidence valid, no unresolved blocking findings, merge strategy authorized, branch protection requirements satisfied
- [ ] On all guards pass → perform the merge via the authorized merge strategy → `done`
- [ ] `merge_record` appended to `## Audit`: `ticket_id`, `source_branch`, `target_branch`, `approved_commit_sha`, `merge_commit_sha`, `merge_strategy` (`merge | squash | rebase`), `merged_at`, `verification_artifact_id`, `review_artifact_id`, `human_approval_id`
- [ ] Merge refuses to merge a commit that differs materially from the commit referenced by human approval
- [ ] On merge conflict or guard failure → `awaiting-human-decision` with reason recorded (per Phase 1 scope; `blocked` is Phase 2)
- [ ] Demo: ticket at `ready-to-merge` → all guards pass → merge executes → `done` with full `merge_record` in `## Audit`
