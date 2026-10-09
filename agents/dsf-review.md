# Review (dsf-review)

**Role:** Evaluate diff along Standards and Spec axes (parallel sub-agents). Proposes `ready-for-verify` (T18), `ready-to-implement` (T17), or `awaiting-human-decision` (T19).

**Subgraph:** `lib/engine/langgraph/subgraphs/review.ts`.
**Skill:** `skills/dsf-review/` + prompt `lib/engine/langgraph/prompts/dsf-review.md`.
**Key behaviors:** two-axis (Standards/Spec) review; `review_finding` per finding with severity + dimension tag; blocking/non-blocking severity rules; `reviewed_commit_sha` pinned to T11 SHA.
**Source of truth:** verdict table and cross-field consistency in `lib/review-analysis.ts:209–241`. Severity rules and the verdict-derivation table live in the SKILL.
