# Bug report — Implement worker generates invalid commit SHA format

**Found at:** Phase C of QA E2E — `dsf dispatch 01` (ticket 01 "add-list-todos", state: ready-to-implement)

**Symptom:** The Implement Sub-agent returns an envelope where `implement_analysis.commit_sha` is not a valid git SHA (e.g., `"commit-a1b2c3d4e5f6..."` instead of a 7-40 hex character string). Zod validation rejects it with: `"must be null or a git commit SHA (7-40 hex characters)"`.

**Expected:** Implement worker must either produce a valid 7-40 hex SHA (`scope_change=false`) or null SHA with non-empty `scope_change_reason` (`scope_change=true`).

**Observed:** LLM generated a fake SHA that doesn't match the hex regex. Also, the mutual consistency check fails because `scope_change=false` but `scope_change_reason` is non-null.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
dsf dispatch 01 --feature=todo-app
# Error: No object generated: response did not match schema.
# Cause: implement_analysis.commit_sha must be null or a git commit SHA
```

**Source location:** `lib/engine/envelope_impl/schemas.ts` — `gitShaSchema = z.string().refine(isGitSha, ...)` + mutual consistency refine on `ImplementAnalysisSchema`.

**Suggested fix:**
1. Strengthen the implement prompt to explicitly state: "commit_sha must be exactly 7-40 lowercase hex characters, or null if scope_change=true".
2. Add a pre-validation retry in `toolLoopNode` that catches SHA format errors and asks the LLM to regenerate.
3. Consider adding a hint in the prompt about the hex-only constraint.
