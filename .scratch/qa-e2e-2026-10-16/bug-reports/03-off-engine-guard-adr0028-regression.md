# Bug: ADR-0028 regression pin fails across dsf-refine and dsf-research

**Found during:** qa-e2e-dsf (Phase E)
**Severity:** medium
**Environment:** off-engine test suite

## Symptom
`tests/skills/off-engine-guard.test.ts:238-257` ("ADR-0028: the chain skills still refuse the auto-chain off-engine (regression pin)") fails. The test checks each of dsf-to-spec, dsf-refine, dsf-research has:
- `## Preconditions` section
- `Precondition refusal` wording
- `dsf run --prompt` or `dsf tui` path

dsf-refine and dsf-research are missing `Precondition refusal` literal. dsf-to-spec passes.

## Root cause
Refactors `569ac69` (dsf-refine) and `bdb8f2c` (dsf-research) removed the duplicated "Precondition refusal" sentence; the regression pin test still asserts it.

## Impact
Blocks the off-engine guard test suite. This is a regression pin per ADR-0028; the chain skills must continue to refuse the auto-chain off-engine.

## Fix
Restore the `Precondition refusal` wording in dsf-refine.md and dsf-research.md Hard rules as specified in bugs #01 and #02.

## Acceptance criteria
- All three chain skills satisfy the regression pin.
- Full `tests/skills/off-engine-guard.test.ts` passes.

## Links
- Test: `tests/skills/off-engine-guard.test.ts:238-257`
- ADR-0028: `docs/adr/0028-off-engine-spec-workflow-bridge.md`
