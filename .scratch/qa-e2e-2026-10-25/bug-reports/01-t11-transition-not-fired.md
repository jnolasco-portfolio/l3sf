# Bug: T11 transition not fired after implement completes

## Description
After implement completes successfully (multiple audit notes showing implementation committed), the ticket remains in `ready-to-implement` state instead of transitioning to `ready-for-ci` via T11.

## Reproduction
1. Create a ticket at `ready-to-implement`
2. Run `l3sf dispatch <NN> --feature=<FEATURE>`
3. Implement completes (audit shows implementation notes)
4. Ticket stays at `ready-to-implement` instead of transitioning to `ready-for-ci`

## Evidence
- Ticket: `.scratch/todo-app/issues/01-as-a-cli-user-i-want-to-add-todos-from-the-command-line-so-i.md`
- State after implement: `ready-to-implement` (should be `ready-for-ci`)
- Audit log shows multiple implement notes but no T11 transition event
- Timestamps: 22:47, 23:02, 23:29, 23:36 - all show implement notes, no transition

## Expected Behavior
After implement commits changes, T11 should fire: `ready-to-implement` → `ready-for-ci`

## Actual Behavior
Ticket remains at `ready-to-implement` despite implementation being complete and committed.

## Severity
High - blocks the entire CI/review/verify/merge flow

## Suggested Fix
Check the implement agent's post-commit logic to ensure it calls the state machine transition after committing.
