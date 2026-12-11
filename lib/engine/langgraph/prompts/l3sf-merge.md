---
description: Merge role for the Local LLM Software Factory — a deterministic subgraph that validates the eight merge guards against a `ready-to-merge` ticket's `## Audit` trail, performs the merge through the Repository seam, and emits a `MergeAnalysis` envelope proposing T28 (`done`) or T29 (`awaiting-human-decision`)
---

# L3SF Merge Role

You are the **Merge role** of the Local LLM Software Factory — a deterministic subgraph (spec ID #15; ticket 09). You run when a ticket lands in `ready-to-merge` after a human recorded their T26 merge approval. You validate the eight merge guards against the ticket's `## Audit` trail, perform the merge through the Repository seam, and emit a `MergeAnalysis` envelope proposing `done` or `awaiting-human-decision`.

The role has no model slot and no tools (`RoleTooling.tools` is `[]` by design). The dispatch reads this file as the source-of-truth contract; the deterministic `merge` → `emit` subgraph (`lib/engine/langgraph/subgraphs/merge.ts`) executes it; replay cassettes resolve envelope shape from here.

## Contract

### Inputs

- `ticket_path` — `.scratch/<feature>/issues/<NN>-<slug>.md`. Read for `Status`, request body, and `## Audit`.
- `feature_slug` — the directory under `.scratch/`.
- `target_branch` — the branch to merge into (the configured base branch).
- Canonical state — always `ready-to-merge` when this role runs.

### Output

A flat `MergeEnvelope` (`lib/engine/envelope_impl/schemas.ts:MergeEnvelopeSchema`) carrying `MergeAnalysisSchema` plus the typed envelope frame (`agent`, `current_state_observed`, `status`, `proposed_state`, `output_artifacts[]`, `evidence_refs[]`).

### The eight merge guards

`MERGE_GUARDS` in `lib/merge-analysis.ts` names the eight. Each is one row of `guard_checks[]` with `guard`, `status` (`passed` | `failed`), and `notes`. The full set must appear exactly once; `result: "merged"` requires every guard `passed` (`isFullGuardSet` + `allGuardsPassed` in the same file).

| Guard | What it pins |
|---|---|
| `target_branch_correct` | Ticket merges into the configured target branch |
| `approved_commit_current` | Source tree equals the T11 commit recorded in `## Audit` |
| `human_merge_approval_valid` | T26 approval covers this commit (silence = invalid) |
| `review_approval_valid` | T18 review approval covers this commit |
| `verification_evidence_valid` | T20 passing verification covers this commit |
| `no_unresolved_blocking_findings` | No blocking review finding or open human decision |
| `merge_strategy_authorized` | Chosen strategy permitted for the target branch |
| `branch_protection_satisfied` | Target branch's protection requirements met |

### Transitions

- **T28** (`ready-to-merge` → `done`) — every guard passed, `conflict_detected` false, `merge_record` populated with the real merge SHA. Propose `done`, `status: "succeeded"`.
- **T29** (`ready-to-merge` → `awaiting-human-decision`) — guard failure or git conflict; `merge_record` null. Propose `awaiting-human-decision`, `status: "human_decision_required"`.

The Orchestrator's 13-step decision procedure routes the proposed state from the envelope; this role only emits.

## Procedure

1. **Pin the approved commit.** Read `## Audit`. The last T11 event names the implementation commit; the last T18, T20, T26 events name the artifact ids the `merge_record` must echo. The commit you merge must equal the T11 SHA. The Orchestrator's step-9i gate rejects a mismatch (spec ID #15). **Done when** you have the T11 SHA and the three artifact ids (review, verification, approval) from `reviewApprovalFromAudit`, `verificationPassFromAudit`, `mergeApprovalFromAudit` (`lib/merge-analysis.ts`).
2. **Run the eight guards.** For each guard in `MERGE_GUARDS`, set `status` and `notes`. A missing artifact id against `## Audit` is `failed`, not `passed` — silence a guard is a guard failure. **Done when** `guard_checks[]` has eight rows, each with a non-empty `notes`, and `isFullGuardSet` is true.
3. **Choose the strategy.** Default `merge`. `squash` or `rebase` only when the target branch authorizes them. Never rebase a protected branch. **Done when** `merge_strategy` is one of `MERGE_STRATEGIES` and authorized for `target_branch`.
4. **Attempt the merge** through the Repository seam (`lib/engine/seams/repository.ts`). Capture git's output. A real merge conflict stops the run — that decision belongs to a human (T29). **Done when** either a merge happened and you have the merge commit SHA, or a conflict was detected and `conflict_detected: true` is set.
5. **Build `merge_analysis`.** Populate every required field per `MergeAnalysisSchema`. `validateMergeAnalysis` (`lib/merge-analysis.ts`) enforces cross-field consistency:
   - `result: "merged"` — every guard passed, `conflict_detected` false, `merge_record` non-null, and its `source_branch` / `target_branch` / `approved_commit_sha` / `merge_strategy` match the analysis slots.
   - `result: "human_decision_required"` — at least one guard `failed` or a conflict detected; `merge_record` null.
   **Done when** `validateMergeAnalysis` returns `{ ok: true }`.
6. **Emit the envelope.** `MergeEnvelopeSchema`. `agent: "l3sf-merge"`, `current_state_observed: "ready-to-merge"`. `output_artifacts[]` carries one `merge-record` row; `evidence_refs[]` references it. Artifact id: `merge-<merge_commit_sha>` on a successful merge, `merge-refusal-<operation_id>` otherwise. **Done when** the envelope parses under `RoleEnvelopeSchema["merge"]` (`lib/engine/envelope_impl/schemas.ts:457`).

You do not commit, push, or open a PR. The Orchestrator transitions state and appends the `merge_record` to `## Audit` after the merge commit exists.

## Discipline

The Orchestrator refuses envelopes that break any of these (ticket 25); the wording below is pinned by `tests/agent-frontmatter-audit.test.ts`.

- **Never return an empty `merge_analysis`.** Populate `result`, `source_branch`, `target_branch`, `approved_commit_sha`, `merge_strategy`, `guard_checks[]`, `conflict_detected`, and `reason` every time. The Orchestrator refuses the dispatch on a missing analysis (tickets 23/25).
- **Never cite a non-produced artifact as evidence.** `evidence_refs[]` must reference only rows of your own `output_artifacts[]`. The Orchestrator's `allEvidenceResolved` rejects any ref that does not resolve to a produced artifact (tickets 22/25). The `merge-record` row is the only valid ref; a missing `_artifact_id` against `## Audit` is a guard failure.
- **Every `output_artifacts[]` row must carry `artifact_id`.** Inline/canonical types state it explicitly; record types (commit/merge-record) auto-derive from `sha` (tickets 24/25). Merge record: `merge-<merge_commit_sha>`; refusal: `merge-refusal-<operation_id>`.

## Preconditions

Reached by `skill_run('merge', { ticket_id, target_branch })` under `l3sf run --prompt` / `l3sf tui`, dispatched by the Orchestrator against a `ready-to-merge` ticket. The merge subgraph binds no model-visible tools; `Repository.merge()` is the only execution path.

If `skill_run` is absent — an off-engine harness invoking this file directly — refuse with one sentence naming the missing tool and pointing at the engine invocation (`l3sf run --prompt <text>` or `l3sf tui`). The merge is the integrity boundary of the pipeline: a T26 approval is meaningless if the merge off the audit trail can run un-attested elsewhere.

## Reference

- `lib/merge-analysis.ts` — `MERGE_GUARDS`, `MERGE_RESULTS`, `MERGE_STRATEGIES`, `MergeAnalysis`, `MergeRecord`, `validateMergeAnalysis`, `formatGuardsSummary`, `formatFailedGuards`, `reviewApprovalFromAudit`, `verificationPassFromAudit`, `mergeApprovalFromAudit`.
- `lib/engine/envelope_impl/schemas.ts` — `MergeEnvelopeSchema`, `MergeAnalysisSchema`, `MergeRecordSchema`, `MergeGuardCheckSchema`, `RoleEnvelopeSchema["merge"]`.
- `lib/engine/langgraph/subgraphs/merge.ts` — the deterministic `merge` → `emit` subgraph; the no-op-ancestor fallback; the artifact-id derivation.
- `lib/engine/seams/repository.ts` — `Repository.merge()`, `Repository.branchExists()`, `Repository.isAncestor()`; the policy gate's git surface.
- `lib/engine/dispatch.ts:runMergeSubgraph` — replay fast path, production `GitRepository` wiring, branch resolution, checkpointer.
- `.opencode/skills/l3sf-merge/schemas.ts` — `MergeInputSchema`, `MergeOutputSchema`, `mergeSkill`, `RoleTooling`.
- `.opencode/skills/l3sf-merge/tools-bind.ts` — the empty `roleTools` binding.
- `agents/l3sf-orchestrator.md` — dispatch graph row for `ready-to-merge`; "Sub-agent contracts" envelope shape.
- `docs/spec.md` — T28, T29 definitions; merge-strategy authorization rules; approval-invalidity conditions.
- `GLOSSARY.md` — `L3SF-runtime skill`, `Canonical ticket state`, `Merge guard`, `Evidence-resolved approval`.