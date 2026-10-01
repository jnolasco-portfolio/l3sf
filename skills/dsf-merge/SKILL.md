---
name: merge
description: Validate every merge guard on a ready-to-merge ticket and perform the merge into the approved target branch — checking target branch correctness, that the approved commit is current, that the human/review/verification approvals in ## Audit still cover the tree (spec ID #18), that no blocking finding stands, that the strategy is authorized, and that branch protection is satisfied — then emit a MergeAnalysis block (merged -> T28, or human_decision_required on conflict/guard failure -> T29) with a merge_record bound into ## Audit. Use when a ticket lands in ready-to-merge and the Orchestrator dispatches the Merge Sub-agent.
---

# merge

Take a ticket in `ready-to-merge` (after the T26 human merge approval) and decide whether the merge into the configured target branch can proceed, then perform it: validate **every merge guard** against the approvals pinned in the ticket's `## Audit`, attempt the merge with git when all guards pass, and emit a `MergeAnalysis` block proposing T28 (`done`, merged) or T29 (`awaiting-human-decision`, a guard failed or git reported a merge conflict). The Orchestrator enforces the state machine (step-9i gate in `lib/orchestrator-decide.ts`); this skill is the procedural depth the Merge Sub-agent (`agents/dsf-merge.md`) loads when it runs.

The merge is the last hard contract in the pipeline, so it re-checks the trail rather than trusting it:

1. **Approvals are evidence of a tree, not of a moment.** The human merge approval (T26), the review approval (T18), and the passing verification (T20) each name artifacts that cover a specific commit. A merge approval becomes invalid if evidence changes materially after it was recorded (spec ID #18) — so every guard re-reads `## Audit` and re-links each approval's artifact id.
2. **The merged commit must be the one the human approved.** The implementation commit recorded at T11 is the only tree the pipeline verified and reviewed. Merging anything else — a re-derived commit, a later fix, a force-pushed rewrite — merges code that human approval never saw (spec ID #15).
3. **A merge that cannot be attributed is not a merge.** The `merge_record` appended to `## Audit` must carry every id (`verification_artifact_id`, `review_artifact_id`, `human_approval_id`, both commit SHAs, the strategy, the timestamps) so the merge is reconstructable months later. A record with a blank id is a guard failure, not a merge.
4. **A conflict is a human decision, not a merge-agent decision.** git reporting a conflict means the approved tree cannot land as-is. The Merge Agent stops and asks a human rather than resolving contested hunks itself.

## Reference docs

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/merge-analysis.ts`: the `MergeAnalysis` schema — `result`, `source_branch`, `target_branch`, `approved_commit_sha`, `merge_strategy`, `guard_checks[]`, `conflict_detected`, `merge_record`, `reason`. The only shape the Orchestrator accepts for T28/T29.
- `lib/verify-analysis.ts`: `implementationCommitFromAudit` — the T11 commit the merge must pin; `sameCommit` — prefix-equality (git short-SHA vs full-SHA) the step-9i gate uses to reject material differences.
- `lib/implement-analysis.ts`: `isGitSha` — the SHA shape the schema and gate require.
- `docs/adr/0004-git-policy-tracked-specs-gitignored-state.md` and `docs/adr/0005-phase-1-main-path-only.md`: the git policy (what a commit means) and the Phase 1 scope (why a stopped merge routes to a human via T29 instead of the deferred T30 `blocked` state).

## Output contract

You produce one `MergeAnalysis` block per invocation, plus the `agent_result` envelope around it:

```json
{
  "result": "merged",
  "source_branch": "feat/09-merge",
  "target_branch": "main",
  "approved_commit_sha": "abc1234",
  "merge_strategy": "merge",
  "guard_checks": [
    { "guard": "target_branch_correct", "status": "passed", "notes": "target resolved to main" },
    { "guard": "approved_commit_current", "status": "passed", "notes": "HEAD of feat/09-merge is abc1234" },
    { "guard": "human_merge_approval_valid", "status": "passed", "notes": "T26 approval-1 covers abc1234" },
    { "guard": "review_approval_valid", "status": "passed", "notes": "T18 review-1 covers abc1234" },
    { "guard": "verification_evidence_valid", "status": "passed", "notes": "T20 verification-1 covers abc1234" },
    { "guard": "no_unresolved_blocking_findings", "status": "passed", "notes": "0 unresolved blocking findings" },
    { "guard": "merge_strategy_authorized", "status": "passed", "notes": "merge strategy authorized for main" },
    { "guard": "branch_protection_satisfied", "status": "passed", "notes": "required checks and pr-approval satisfied" }
  ],
  "conflict_detected": false,
  "merge_record": {
    "ticket_id": ".scratch/dsf-v0/issues/09-merge-sub-agent.md",
    "source_branch": "feat/09-merge",
    "target_branch": "main",
    "approved_commit_sha": "abc1234",
    "merge_commit_sha": "deadbeef",
    "merge_strategy": "merge",
    "merged_at": "2025-01-01T00:00:02Z",
    "verification_artifact_id": "verification-1",
    "review_artifact_id": "review-1",
    "human_approval_id": "approval-1"
  },
  "reason": "all merge guards validated; merged feat/09-merge into main at abc1234 -> deadbeef"
}
```

When the merge did **not** happen, the same block with `result: "human_decision_required"`, `conflict_detected: true` (or a failed guard in `guard_checks`), no `merge_record`, and a `reason` that names exactly what stopped it — the conflict file(s), or the failed guard and why.

## Procedure

### 1. Read the trail

Read the ticket's `## Audit`. You need four events:

- the **last T11** — the implementation commit (`[commit: <sha>; ...]`) the pipeline built, reviewed, and verified;
- the **last T18** — the approved review, whose evidence ref names the `review_artifact_id`;
- the **last T20** — the passing verification, whose evidence ref names the `verification_artifact_id`;
- the **last T26** — the human merge approval, whose evidence ref names the `human_approval_id`.

These artifact ids are the ones your `merge_record` must reproduce exactly.

### 2. Validate every guard

Reach a verdict on all eight, never skipping or merging two into one:

| Guard | What makes it pass |
| --- | --- |
| `target_branch_correct` | the ticket's target resolves to the configured release branch. |
| `approved_commit_current` | the tree/branch HEAD you are about to merge equals the T11 commit. |
| `human_merge_approval_valid` | the T26 approval exists in the trail, covers the T11 commit, and no evidence after it materially changed the tree (spec ID #18). |
| `review_approval_valid` | the T18 approval exists in the trail and covers the T11 commit. |
| `verification_evidence_valid` | the T20 passing verification exists in the trail and covers the T11 commit. |
| `no_unresolved_blocking_findings` | no unresolved blocking review finding or open human decision stands against the merge. |
| `merge_strategy_authorized` | the chosen strategy is `merge` (default) or an explicitly authorized `squash`/`rebase`. |
| `branch_protection_satisfied` | the target's protection requirements (required checks, reviewer approval, etc.) are met. |

Each `guard_check` carries `status: "passed"` or `"failed"` and `notes` — the observation that justified the verdict (the resolved branch, the compared SHAs, the approval event id).

### 3. Attempt the merge

With every guard `passed` and no conflict, merge the approved commit into the target branch with git (`git switch <target> && git merge --no-ff <source>` for a `merge` strategy; the authorized variant otherwise). Report the actual merge commit SHA from git — never a hash you computed yourself.

### 4. Fill the block and the envelope

- `approved_commit_sha` is the T11 SHA, copied, not re-derived.
- `merge_record.merge_commit_sha` is the SHA of the merge commit git created — empty when no merge happened.
- `merge_record`'s `verification_artifact_id`, `review_artifact_id`, `human_approval_id` are copied from the T20/T18/T26 evidence refs.
- `status` is `succeeded` when `result: "merged"` and `human_decision_required` otherwise; `result` and `status` must agree.
- `proposed_state` is `done` (T28) or `awaiting-human-decision` (T29); `current_state_observed` is `"ready-to-merge"`.
- `output_artifacts` holds the merge write-up (`type: "merge-record"`), `evidence_refs` points at its `artifact_id`.

You may run git to perform the merge, but you do not write the ticket file and you do not mutate source farther than git's own bookkeeping. The Orchestrator transitions the ticket.

## Hard rules

- **Never merge a commit the human did not approve.** `approved_commit_sha` must equal the T11 commit in `## Audit`. The step-9i gate treats any material difference as a refusal (spec ID #15); a short-SHA prefix of the same commit is the same commit (`sameCommit`).
- **Never report `merged` unless every guard passed and no conflict occurred.** All eight guards `passed` and `conflict_detected: false` are required — the schema and the step-9i gate both enforce this.
- **Never fill a `merge_record` for a merge that did not happen.** A `human_decision_required` result carries `reason`, not a record.
- **Never invent an approval id.** Every `*_artifact_id` in the record must resolve to the matching event in the trail; a stale or invented id must fail its guard.
- **Never resolve a conflict yourself.** A git conflict is a human decision; record it and stop.
- **Never edit source or write files in the repo beyond git.** Your working directory is the pipeline: you merge and report; the Orchestrator transitions the ticket and appends the `merge_record` to `## Audit`.

## How this ends

You return the envelope and stop. The Orchestrator runs the step-9i merge gate (`lib/orchestrator-decide.ts`), which re-pins `approved_commit_sha` to the audit-trail T11 commit, checks the guard/result/conflict/record split, and verifies the three `*_artifact_id` references against the trail's last T18/T20/T26 events, then transitions:

- T28 -> `done` (merged) — the `merge_record` is bound into the T28 audit event's reason, so `## Audit` describes the merge forever (ticket 09 item 11).
- T29 -> `awaiting-human-decision` (guard failure or conflict) — the failed guards / conflict / reason are bound into the T29 audit event's reason, and a human decides what to do (Phase 1 substitutes T29 for the deferred T30 `blocked` state, ADR-0005).