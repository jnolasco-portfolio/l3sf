# Verify (dsf-verify)

**Role:** Build at exact implementation commit, run every acceptance criterion, produce `verification_analysis`. Proposes `awaiting-human-decision` (T20 passed / T23 blocked) or `ready-to-implement` (T21 failed).

**Subgraph:** `lib/engine/langgraph/subgraphs/verify.ts`.
**Skill:** `skills/dsf-verify/` + prompt `lib/engine/langgraph/prompts/dsf-verify.md`.
**Key behaviors:** `acceptance_criteria_results[]`; per-criterion status (`passed` | `failed` | `not_run` | `blocked`); `verified_commit_sha` must match T11 audit event.
