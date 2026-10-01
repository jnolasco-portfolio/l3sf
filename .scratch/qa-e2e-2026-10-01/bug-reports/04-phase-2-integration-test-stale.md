# Bug 04 — `tests/phase-2-integration.test.ts` references stale ParsedTicket shape

## Severity
Typecheck error. Test-only regression. Likely predates the Phase 2 commit.

## Symptoms
- `tests/phase-2-integration.test.ts(78,5): error TS2353: Object literal may only specify known properties, and 'status' does not exist in type 'Promise<ParsedTicket> & { filePath: string; auditEvents: any[]; }'.`
- Line 114: missing required properties `status`, `body`, `evidenceSha`,
  `evidenceRecordedAt` from `ParsedTicket`.
- Lines 153, 337: literal type `"note"` not assignable to expected union
  `"review" | "specification" | "acceptance-criteria" | "diff" | "commit" | "test-report" | "build-log" | "approval" | "verification" | "merge-record" | "commit_message"`.

## Root cause
Test file is out of date with the current `ParsedTicket` shape. The test
constructor expects synchronous result but receives a Promise; the audit
event type does not accept `"note"`.

## Why it matters
- Phase 2 integration coverage is non-runnable, so we cannot rely on
  automated regression detection for Phase 2 transitions.

## Fix direction
Update the test to await the parser and use the canonical audit event types,
or extend the audit event union to include `"note"` if it is a real,
intentional event kind.

## Acceptance criteria
1. `npm run typecheck` no longer reports `tests/phase-2-integration.test.ts`.
2. `npm test` runs the file and reports a deterministic outcome (pass or
   intentional skip).
