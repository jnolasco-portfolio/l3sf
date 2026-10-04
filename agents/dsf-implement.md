# Implement (dsf-implement)

**Role:** Implement test-first inside approved scope, land exactly one commit, emit `implement_analysis`. Proposes `ready-for-ci` (T11) or `awaiting-human-decision` (T12, scope change).

**Subgraph:** `lib/engine/langgraph/subgraphs/implement.ts`.
**Skill:** `skills/dsf-implement/` + prompt `lib/engine/langgraph/prompts/dsf-implement.md`.
**Key behaviors:** red-green-refactor loop at pre-agreed seams; `commit_sha` validation (7-40 hex); `scope_change` consistency; `output_artifacts` `type: "commit"`.
