# Bug: ADR-0028 regression pin fails across l3sf-refine and l3sf-research

**Found during:** qa-e2e-l3sf (Phase E)
**Severity:** medium
**Environment:** off-engine test suite

## Symptom
`tests/skills/off-engine-guard.test.ts:238-257` ("ADR-0028: the chain skills still refuse the auto-chain off-engine (regression pin)") fails. The test checks each of l3sf-to-spec, l3sf-refine, l3sf-research has:
- `## Preconditions` section
- `Precondition refusal` wording
- `l3sf run --prompt` or `l3sf tui` path

l3sf-refine and l3sf-research are missing `Precondition refusal` literal. l3sf-to-spec passes.

## Root cause
Refactors `569ac69` (l3sf-refine) and `bdb8f2c` (l3sf-research) removed the duplicated "Precondition refusal" sentence; the regression pin test still asserts it.

## Impact
Blocks the off-engine guard test suite. This is a regression pin per ADR-0028; the chain skills must continue to refuse the auto-chain off-engine.

## Fix
Restore the `Precondition refusal` wording in l3sf-refine.md and l3sf-research.md Hard rules as specified in bugs #01 and #02.

## Acceptance criteria
- All three chain skills satisfy the regression pin.
- Full `tests/skills/off-engine-guard.test.ts` passes.

## Links
- Test: `tests/skills/off-engine-guard.test.ts:238-257`
- ADR-0028: `docs/adr/0028-off-engine-spec-workflow-bridge.md`
