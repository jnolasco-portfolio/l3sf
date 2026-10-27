# Bug: T11 commit SHA not recorded, causing T28 merge failure

## Description
When T11 transition doesn't fire (see bug 01), the implement agent keeps re-dispatching and creating new commits. The audit log shows T11 notes but no transition event, and the commit SHA is recorded as '(none)'. This causes T28 (merge) to fail because the merge analysis can't find the implementation commit.

## Evidence
- Ticket: `.scratch/todo-app/issues/01-as-a-cli-user-i-want-to-add-todos-from-the-command-line-so-i.md`
- Error: `transition T29 requires merge_analysis.approved_commit_sha to equal the implementation commit recorded in ## Audit (T11: '(none)')`
- The T11 transition never fired (ticket stayed at `ready-to-implement`)
- Multiple implement notes were added but no T11 transition event

## Root Cause
The implement agent completes its work but doesn't trigger the state machine transition to `ready-for-ci`.

## Impact
Blocks entire CI/review/verify/merge flow. Cannot test T13, T18, T20, T26, T28 without fixing T11 first.

## Workaround Used
Manually edited ticket status from `ready-to-implement` → `ready-for-ci` → `ready-for-review` → `ready-for-verify` → `awaiting-human-decision` to test other transitions.

## Severity
Critical - blocks entire workflow
