# Bug: T11 transition still not fired after implement completes (re-run 2026-10-27)

## Description
After the fixes in commits `07412f1` (parse numbered AC) and `f24371d` (parse checkbox format), the T11 transition still does not fire automatically. The implement agent completes its work and commits changes, but the ticket remains at `ready-to-implement` instead of transitioning to `ready-for-ci`.

## Evidence
- Multiple implement dispatch notes added with binding refresh
- Audit shows "One commit, T11 to ready-for-ci" in the reason text
- But no `transition_id: "T11"` event appears in the audit log
- Ticket stays at `ready-to-implement` after implement completes
- Manual status edit required to continue the sweep

## Root Cause
The implement agent's envelope submission is not triggering the state machine transition. This may be a timing issue, a missing tool call, or a bug in the transition logic after the opencode carrier refactor.

## Impact
Blocks the entire CI/review/verify/merge pipeline. Cannot test T13, T18, T20, T26, T28 without fixing T11 first.

## Workaround Used
Manually edited ticket status from `ready-to-implement` → `ready-for-ci` to continue testing later transitions.

## Severity
Critical - blocks entire workflow

## Fix Required
Investigate why T11 transition is not firing after implement completes. Check:
1. Is the envelope being submitted correctly?
2. Is the commit_sha properly extracted from create_commit?
3. Is the state machine transition being triggered?