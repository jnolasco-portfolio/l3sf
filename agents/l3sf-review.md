# Review (l3sf-review)

**Role:** Evaluate diff along Standards and Spec axes (parallel sub-agents). Proposes `ready-for-verify` (T18), `ready-to-implement` (T17), or `awaiting-human-decision` (T19).

**Host:** `lib/engine/opencode-carrier.ts` (model loop, via `lib/engine/dispatch.ts` › `runAgent`).
**Typed contract:** `skills/l3sf-review/schemas.ts`.
**Prompt:** `lib/engine/langgraph/prompts/l3sf-review.md`.
**Key behaviors:** two-axis (Standards/Spec) review with a ponytail over-engineering filter on added surface area; `review_finding` per finding with severity + dimension tag (over-engineering findings tag as `design quality`); blocking/non-blocking/informational severity rules (over-engineering is at most `non_blocking`); `reviewed_commit_sha` pinned to T11 SHA.
**Source of truth:** verdict table and cross-field consistency in `lib/review-analysis.ts:209–241`. Severity rules and the verdict-derivation table live in the bundled prompt.
