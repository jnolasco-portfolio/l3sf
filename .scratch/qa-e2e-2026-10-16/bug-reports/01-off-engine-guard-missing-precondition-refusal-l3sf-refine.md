# Bug: off-engine-guard test expects 'Precondition refusal:' in dsf-refine.md Hard rules

**Found during:** qa-e2e-dsf (Phase E), Wed Oct 15/Thu Oct 16 2026
**Component:** `lib/engine/langgraph/prompts/dsf-refine.md`
**Severity:** medium
**Environment:** off-engine test suite

## Symptom
`tests/skills/off-engine-guard.test.ts:110-116` and `tests/skills/off-engine-guard.test.ts:238, 250` assert `/Precondition refusal/` in `dsf-refine.md`, but the prompt's Hard rules do not contain the literal. The test fails.

## Root cause
Commit `569ac69` ("refine(prompt): number procedure 1-10, trim off-engine refusal dup, drop Boundary with Research") removed the standalone `Precondition refusal:` bullet from dsf-refine Hard rules while the tests still pin it. dsf-to-spec kept its `**Precondition refusal**:` bullet.

## Impact
- The off-engine guard test suite fails: `dsf-refine hard rules: precondition refusal rule documented` fails.
- Regression pin test `ADR-0028: the chain skills still refuse the auto-chain off-engine (regression pin)` fails for dsf-refine.
- The pinned contract (documented in `docs/agents/off-engine-skill-contract.md`) requires the Hard rules section to gain a `Precondition refusal` rule.

## Fix
Restore the `Precondition refusal` Hard-rules bullet in `lib/engine/langgraph/prompts/dsf-refine.md`. The wording should match the contract: refuse before step 4 (research phase) when `skill_run` is absent, naming `dsf run --prompt <text>` or `dsf tui`, do not produce `spec.md`, do not echo off-engine phrasing to `reason`/frontmatter/audit. See `skills/dsf-to-spec/SKILL.md` for the canonical phrasing.

Suggested insertion in Hard rules:
```
- **Precondition refusal:** When `skill_run` is not exposed by the current harness, refuse before step 4 with a single sentence naming the missing tool and pointing at `dsf run --prompt <text>` / `dsf tui`. Do not hand-run research or write `spec.md`. Do not echo off-engine phrasing into your `reason` field, spec frontmatter, or audit. See `docs/agents/off-engine-skill-contract.md`.
```

## Acceptance criteria
- `tests/skills/off-engine-guard.test.ts` passes for dsf-refine.
- Regression pin for dsf-refine passes.
- No duplication beyond what the test expects (the test just checks for the literal).

## Links
- Failing tests: `tests/skills/off-engine-guard.test.ts:110, 250`
- Source: `lib/engine/langgraph/prompts/dsf-refine.md`
- Commit: 569ac69
- ADR-0028: off-engine spec-workflow bridge
