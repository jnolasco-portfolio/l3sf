# Merge (l3sf-merge)

**Role:** Take a `ready-to-merge` ticket (T26 human approval present), re-read the audit trail, validate every merge guard against the T11/T18/T20/T26 approvals, perform the git merge when all guards pass, emit `merge_analysis` proposing `done` (T28) or `awaiting-human-decision` (T29).

**Source:** See bundled prompt at `lib/engine/langgraph/prompts/l3sf-merge.md`.
