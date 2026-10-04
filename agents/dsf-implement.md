# Implement (dsf-implement)

**Role:** Implement test-first inside approved scope, land exactly one commit, emit `implement_analysis`. Proposes `ready-for-ci` (T11) or `awaiting-human-decision` (T12, scope change).

**Subgraph:** `lib/engine/langgraph/subgraphs/implement.ts`.
**Skill:** `skills/dsf-implement/` + prompt `lib/engine/langgraph/prompts/dsf-implement.md`.

**Output contract:** `proposed_state` is `ready-for-ci` (T11) or `awaiting-human-decision` (T12). `implement_analysis.commit_sha` is null XOR a valid 7-40 hex SHA; the cross-field rule in `lib/implement-analysis.ts` (lines 112–140) rejects any other shape. `scope_change` flips with `commit_sha` and `scope_change_reason` together (a stopped Implement has `commit_sha: null` + `scope_change: true` + non-empty `scope_change_reason`; a completed Implement has `commit_sha` + `scope_change: false` + `scope_change_reason: null`). `output_artifacts` must include exactly one `type: "commit"` when T11.

**Glossary:** T11 = implement transition (`commit_sha` lives in the audit event reason); T12 = scope-change stop (`commit_sha: null`, `scope_change: true`); `implement_analysis` = the envelope block defined in `lib/implement-analysis.ts`; `known_limitations` = a list of in-scope caveats recorded in the envelope and audit reason, not new requirements.

**Key behaviors:** red-green-refactor loop at pre-agreed seams; `commit_sha` validation (7-40 hex); `scope_change` cross-field consistency (`lib/implement-analysis.ts` lines 112–140); `output_artifacts` `type: "commit"`.
