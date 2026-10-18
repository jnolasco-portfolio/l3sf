---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Implementer + Reviewer leverage context7 via spec.md tech stack

## Problem Statement

DSF's research phase pre-cooks `context7_id` bindings into `## External Dependencies` and renders them as `**Resolved Libraries:**` in ticket preambles. The implementer and reviewer currently read these bindings but cannot query context7 themselves — only research has `context7_query` in its tool allowlist. This means:

1. Implementer discovers API surface from `node_modules` types instead of canonical docs, risking drift when installed versions diverge from context7's resolved version.
2. Reviewer cannot independently verify API calls against source documentation, weakening the drift detection guarantee.
3. Null `context7_id` results (unindexed packages) silently pass through without T12 blocking.

The fix: bind `context7_query` to both implement and review roles, add structured prompt discipline using `write_todo` enumeration, and extend research's stack discovery to scan relevant manifest files (package.json, tsconfig.json, vitest.config.ts, etc.).

## Proposed Solution

Three coordinated changes:

1. **Tool binding expansion**: Add `context7_query` to `skills/dsf-implement/schemas.ts` `RoleTooling.tools` and `skills/dsf-review/schemas.ts` `RoleTooling.tools`. Remove the NFR-1 regression pin that asserted it was absent from implement.

2. **Prompt discipline**: Add a `## Library grounding` section to both `lib/engine/langgraph/prompts/dsf-implement.md` and `lib/engine/langgraph/prompts/dsf-review.md`. Pattern mirrors `dsf-implement.md:19-25` (the existing `write_todo` enumeration). Each role enumerates libraries from `## External Dependencies` as `write_todo` items, calls `context7_query` per library with its `context7_id`, and records the result in `known_limitations` before proceeding.

3. **Research manifest scanning**: Extend `lib/engine/langgraph/prompts/dsf-research.md` procedure step 2 (Repo scan) to also read package manifests. Detect runtime deps, dev deps, and platform dependencies. Populate `## External Dependencies` with all discovered packages, including explicit `context7_id: null` entries for unindexed packages.

## Out of Scope

- Adding `context7_query` to triage or other roles.
- Modifying the bridge (`bin/dsf-mcp.ts`) — it already passes through `context7_query`.
- Write-back to spec.md from implement or review — spec.md stays research-authored.
- `web_search` gate changes — remains gated by policy gate as before.
- Multi-feature workflows or parallel context7 calls within a single role's run.

## User Stories

- As an implementer, I want to query context7 for each library in the tech stack before writing code, so I use the documented API surface instead of inferred types.
- As a reviewer, I want to independently query context7 for each library after the diff, so I can verify the implemented APIs match the canonical docs.
- As a reviewer, I want `known_limitations` to cite specific context7 queries, so drift between implemented and documented APIs is visible in the audit trail.
- As a researcher, I want to scan package manifests automatically, so `## External Dependencies` is complete and no library is missed.

## Functional Requirements

- **FR-1**: `skills/dsf-implement/schemas.ts` `RoleTooling.tools` includes `context7_query`.
- **FR-2**: `skills/dsf-review/schemas.ts` `RoleTooling.tools` includes `context7_query`.
- **FR-3**: `lib/engine/langgraph/prompts/dsf-implement.md` gains a `## Library grounding (write_todo workflow)` section between **Procedure** and **TDD rules**, instructing the agent to enumerate each library from `## External Dependencies` as a `write_todo` item, call `context7_query` per item, and record results in `known_limitations`.
- **FR-4**: `lib/engine/langgraph/prompts/dsf-review.md` gains an equivalent `## Library verification (write_todo workflow)` section, instructing the reviewer to enumerate libraries, call `context7_query`, and record verification results in `known_limitations`.
- **FR-5**: `lib/engine/langgraph/prompts/dsf-research.md` procedure step 2 (Repo scan) reads `package.json`, `tsconfig.json`, `vitest.config.ts`, and any `.eslintrc*` files at the repo root. Populates `## External Dependencies` with all detected packages.
- **FR-6**: `tests/agent-frontmatter-audit.test.ts` contains assertions that `context7_query` is in both implement and review `RoleTooling.tools`. The old NFR-1 pin (asserting absence from implement) is removed or flipped.

## Non-Functional Requirements

- **NFR-1**: No change to `lib/mcp/server.ts` or the bridge tool surface. The bridge already exposes `context7_query`.
- **NFR-2**: No write-back to spec.md from implement or review. The spec remains research-authored.
- **NFR-3**: `web_search` policy gate unchanged. No new network surface.
- **NFR-4**: Null `context7_id` handling unchanged from ADR-0017: research emits `context7_id: null`, implement/review record `known_limitations` and stop at T12.
- **NFR-5**: One commit per ticket. No schema migration.

## Testing Strategy

- **Discipline tests**: `tests/agent-frontmatter-audit.test.ts` asserts FR-1, FR-2, FR-3, FR-4 content. Pattern from existing tickets 22/23/25.
- **Regression tests**: `tests/engine/langgraph/implement.test.ts` and `tests/engine/langgraph/review.test.ts` pass with same count. Prompt edits are content-only; envelope schemas and subgraph wiring are untouched.
- **Research manifest scan**: Add unit tests for `dsf-research` scanning package manifests and populating `## External Dependencies`.

## Testable Acceptance Criteria

- [ ] AC1 _(lifted)_: `skills/dsf-implement/schemas.ts` `RoleTooling.tools` includes `context7_query`.
- [ ] AC2 _(lifted)_: `skills/dsf-review/schemas.ts` `RoleTooling.tools` includes `context7_query`.
- [ ] AC3 _(lifted)_: `lib/engine/langgraph/prompts/dsf-implement.md` contains `## Library grounding (write_todo workflow)` section with `write_todo` and `context7_query` tokens.
- [ ] AC4 _(lifted)_: `lib/engine/langgraph/prompts/dsf-review.md` contains `## Library verification (write_todo workflow)` section with `write_todo` and `context7_query` tokens.
- [ ] AC5 _(lifted)_: `lib/engine/langgraph/prompts/dsf-research.md` references reading `package.json` and manifest files in its repo scan step.
- [ ] AC6 _(lifted)_: `tests/agent-frontmatter-audit.test.ts` contains assertions for AC1-AC5. Old NFR-1 pin removed or flipped.
- [ ] AC7 _(refined)_: `node --test tests/agent-frontmatter-audit.test.ts` passes green.
- [ ] AC8 _(refined)_: `node --test tests/engine/langgraph/implement.test.ts` and `tests/engine/langgraph/review.test.ts` pass with same count as before.

## Edge Cases

- **Package not in context7 index**: `context7_id: null` emitted by research. Implement/review record `known_limitations: "<name>@<version> context7 returned null; API surface unverified"` and stop at T12.
- **Multiple versions in lockfile**: Research picks the version from `package.json` dependencies (not devDependencies) unless the ticket references test tooling.
- **Lockfile-only packages**: If a package appears only in `package-lock.json` but not `package.json`, research still includes it if detectable.
- **No package manifests**: Greenfield repo with no `package.json` yet. Research emits empty `## External Dependencies`. Implement/review proceed with no library grounding required.
- **Bridge invocation**: Off-engine implementer/reviewer can call `context7_query` via the bridge immediately after prompt updates land.

## Error-Handling Requirements

- **`context7_query` returns `context7_id: null`**: Implement/review stop at T12 with `scope_change_reason: "library surface unavailable: <name>@<version> context7 returned null"`.
- **`context7_query` throws `Context7UnavailableError`**: Same T12 stop. `known_limitations: "<name>@<version> context7 unavailable; API surface unverified"`.
- **Missing `## External Dependencies` section**: Single `consume-library-grounding` write_todo item, completed immediately. No library grounding required.

## External Dependencies

- `context7_query` tool — already in `TOOL_NAMES` (`lib/engine/seams/tools.ts:46`). Gaining new bindings in implement and review.
- `write_todo` tool — already in implement's and review's `RoleTooling.tools` (`skills/dsf-implement/schemas.ts:46`, `skills/dsf-review/schemas.ts`).
- `package.json` / manifest files — read by research during repo scan phase.

## Codebase Anchors

- `skills/dsf-implement/schemas.ts:46` — `RoleTooling.tools` array, add `context7_query`.
- `skills/dsf-review/schemas.ts` — `RoleTooling.tools` array, add `context7_query`.
- `lib/engine/langgraph/prompts/dsf-implement.md:19-25` — insertion point for `## Library grounding` section.
- `lib/engine/langgraph/prompts/dsf-review.md` — insertion point for `## Library verification` section (same pattern).
- `lib/engine/langgraph/prompts/dsf-research.md:22-31` — repo scan step, extend to read manifest files.
- `tests/agent-frontmatter-audit.test.ts:180-198` — existing NFR-1 pin to be removed/flipped.

## Data and Migration Considerations

- No schema migration. `ImplementAnalysisSchema` and `ReviewAnalysisSchema` already support `known_limitations` entries.
- No new constants or persisted state. Tool binding changes are runtime-only.
- Existing `## External Dependencies` entries remain valid. New manifest-discovered packages are appended.

## Security and Privacy Considerations

- No new network surface. `context7_query` was already wired in the engine; we're only expanding who can call it.
- No secrets exposed. context7 API key is read from `CONTEXT7_API_KEY` env var, same as research.
- No file writes from implement/review beyond their existing scope.

## Observability Requirements

- **Audit trail**: Each `context7_query` call appears in the implementer's/reviewer's `write_todo` items. The audit log shows `in_progress` → `complete` transitions per library.
- **`known_limitations` citations**: Implementer/reviewer record specific context7 lookups (e.g., "queried `/tanstack/query` for `useQuery` signature") in `known_limitations`.
- **T12 on null**: When context7 returns null, the T12 stop is visible in the audit log with the full `scope_change_reason`.

## Rollback Considerations

- Revert the tool binding: remove `context7_query` from implement and review schemas. Flip the test assertions back.
- Revert the prompt edits: remove the new sections from `dsf-implement.md` and `dsf-review.md`.
- Revert the research manifest scan: remove manifest reading from `dsf-research.md`.
- No data loss. No schema changes. Clean revert.

## Applicable ADRs

- **ADR-0017** (research phase sub-skill) — the context7 binding and `context7_id: null` fallback contract.
- **ADR-0019** (`write_todo` tracking) — the observable workflow pattern used for library grounding.
- **ADR-0018** (thin-ticket source pointer) — no change; `**Resolved Libraries:**` still rendered from research output.
- **ADR-0028** (off-engine spec workflow bridge) — no change; bridge already passes through `context7_query`.

## Open Questions

- **Q1**: Should the `write_todo` pattern use a single item per library, or batch all libraries into one `write_todo`? Recommendation: one item per library for granular audit visibility.
- **Q2**: Should review's section be called `## Library verification` or `## Library grounding` (same as implement)? Recommendation: `## Library verification` to distinguish the intent (verify vs. consume).
