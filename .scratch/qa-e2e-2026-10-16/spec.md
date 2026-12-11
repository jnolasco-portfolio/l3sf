# Off-engine precondition-refusal wording restored in l3sf-refine and l3sf-research prompts

## Problem Statement

The off-engine guard test suite fails. `tests/skills/off-engine-guard.test.ts` pins a `Precondition refusal` rule in the Hard rules of every chain skill (`l3sf-to-spec`, `l3sf-refine`, `l3sf-research`), and the header of the file explains why: the contract requires refusal at the precondition boundary when the engine tool surface (`skill_run`, `context7_query`, `web_search`) is absent, plus a documented standalone contract.

Two refactors removed the literal from `lib/engine/langgraph/prompts/l3sf-refine.md` (commit `569ac69`) and `lib/engine/langgraph/prompts/l3sf-research.md` (commit `bdb8f2c`). `skills/l3sf-to-spec/SKILL.md` kept its rule. The tests were not updated, so they now fail even though the refusals remain described in prose.

## Solution

Restore a `Precondition refusal` Hard-rules bullet in each of the two prompt files, matching the canonical phrasing already carried by `skills/l3sf-to-spec/SKILL.md`. The bullet names the missing tool, points at `l3sf run --prompt <text>` / `l3sf tui`, and forbids producing `spec.md` (refine) or hand-researching / emitting a stub envelope (research) when the engine surface is absent.

## User Stories

1. As a L3SF maintainer, I want the off-engine guard test suite green, so that the precondition-refusal contract is machine-pinned rather than resting on prose.
2. As a L3SF maintainer, I want the three chain skills to document the refusal identically, so that a future refactor cannot silently drop it from one of them.
3. As an off-engine harness consumer, I want the prompt to name `l3sf run --prompt` / `l3sf tui` when refusing, so that I know the supported path to grounded work.

## Implementation Decisions

- Edit only the two prompt markdown files. Do not touch `skills/l3sf-to-spec/SKILL.md` (already correct) or the tests (they pin the intended contract).
- Add the rule as a `- **Precondition refusal:** ...` bullet in the existing Hard rules section of each file. Do not reintroduce unrelated duplication; keep the existing `## Preconditions` paragraph and add the pinning bullet.
- For `l3sf-research.md`, keep both the `**Precondition tool absent**` phrase in `## Preconditions` (the test at line 159 pins it) and add the `Precondition refusal:` bullet.
- No code, schema, or behavior change. Markdown-only.

## Testing Decisions

- The existing test is the spec: `tests/skills/off-engine-guard.test.ts`, tests at lines 72-78, 110-116, 149-162, 238-257. Good tests assert external behavior of the artifact (the prompt text the agent reads), not implementation details.
- Verify by running `npx tsx --test tests/skills/off-engine-guard.test.ts` and then the full suite once.

## Out of Scope

- Any change to the refusal behavior itself (it already refuses).
- Any change to the bridge (`bin/l3sf-mcp.ts`), ADR-0028 tool partition, or the off-engine contract doc.
- Reworking the prompt structure or deduplicating further.

## Further Notes

Found during the qa-e2e-l3sf sweep. Bug reports: `.scratch/qa-e2e-2026-10-16/bug-reports/01-…refine.md`, `02-…research.md`, `03-…adr0028-regression.md`, `04-…applicable-adrs….md`, `05-…test-file-typecheck-errors.md`, `06-…brave-search-unavailable.md`.
