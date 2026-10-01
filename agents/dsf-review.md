# Review (dsf-review)

**Role:** Evaluate diff against 12-dimension rubric (`skills/dsf-review/SKILL.md`). Proposes `ready-for-verify` (T18), `ready-to-implement` (T17), or `awaiting-human-decision` (T19).

**Subgraph:** `lib/engine/langgraph/subgraphs/review.ts`.
**Skill:** `skills/dsf-review/` + prompt `lib/engine/langgraph/prompts/dsf-review.md`.
**Key behaviors:** `review_finding` per dimension; `reviewed_commit_sha`; blocking/non-blocking finding rules; `review_analysis` envelope.
