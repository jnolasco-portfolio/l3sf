# Merge (dsf-merge)

**Role:** Re-read audit trail to pin T11 commit + T18/T20/T26 approvals, validate merge guards, emit `merge_analysis`. Proposes `done` (T28) or `awaiting-human-decision` (T29).

**Subgraph:** `lib/engine/langgraph/subgraphs/merge.ts`.
**Skill:** `skills/dsf-merge/` + prompt `lib/engine/langgraph/prompts/dsf-merge.md`.
**Key behaviors:** `approved_commit_sha` must equal T11; `merge_record` required for T28; `review_artifact_id` / `verification_artifact_id` / `human_approval_id` resolve to audit trail.
