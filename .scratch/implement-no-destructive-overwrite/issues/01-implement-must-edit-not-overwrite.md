# The implement role must edit existing files, not overwrite them

**Status:** done

**What to build:** one clause in `lib/engine/langgraph/prompts/l3sf-implement.md`'s Per-call directive that names the cost of a whole-file overwrite, the matching sentence in the `write_file` tool description (`lib/engine/seams/tools.ts`), plus source pins in `tests/agent-frontmatter-audit.test.ts`.

**Live evidence (sweep qa-e2e-quick-2026-10-20-ling, round 3, ticket 06, implement dispatch 1):** the dispatch rewrote whole files instead of editing them. The working tree after the dispatch:

```
 src/cli.ts           | 125 ++++-----------
 src/server.ts        | 124 +-------------
 src/storage.ts       |  55 ++++---
 tests/cli.test.ts    | 136 +++-------------
 tests/server.test.ts | 173 +-----------------
```

`src/cli.ts` lost the `add`/`list`/`done`/`rm`/`clear` subcommands (ticket 03, FR-1), `src/server.ts` lost the POST/PATCH/DELETE routes and the static-serving mounts (tickets 04 and 05), and both test files lost the AC-1..AC-12 suites. The model noticed at the step ceiling and stopped honestly (T12: "the implementation attempt destroyed committed work from merged tickets 03/05 … Stopping here with scope_change to avoid committing scope destruction"). The sweep re-dispatched it with a restore directive, and the role had to reconstruct the HEAD content from `inspect_git_diff` — the implement tool surface has no way to restore a file.

**Root shape:** two homes, both of which the model reads at dispatch time, sanction the overwrite.

- The implement tool surface offers `write_file` — its description reads "Create or overwrite a file in the workspace with the given UTF-8 content" — next to `apply_patch` ("modify an existing file with exact-match hunks"). `l3sf-implement.md` says "For NEW files … use `write_file`" but never states that overwriting an existing committed file destroys the merged work of earlier tickets. The model read the tool's own description and used `write_file` for the red-green cycle.
- The Per-call directive's step 1 lead-in said "`write_file` (new or full-overwrite files)", naming the full-overwrite mode as a sanctioned choice.

**Fix (one home each):**

1. **Prompt** — the Per-call directive's step 1: `apply_patch` for a file that exists, `write_file` for a file that does not exist yet, and the cost of the overwrite named in one clause. The lead-in loses "or full-overwrite files".
2. **Tool description** — `write_file`'s description keeps its accurate capability ("Create or overwrite a file …") and gains the same cost clause, so the schema and the prompt agree. The description is the channel that produced the defect; a prompt rule alone is a mitigation, not a closure.

**Acceptance criteria:**

1. `l3sf-implement.md`'s Per-call directive pairs `apply_patch` with existing files and `write_file` with new files, names the target for replacing existing content (including content the ticket's scope fully rewrites), and names the cost of a whole-file overwrite.
2. `write_file`'s tool description in `lib/engine/seams/tools.ts` names the same cost.
3. Source-pin tests in `tests/agent-frontmatter-audit.test.ts` (sibling pin style, anchored on stable identifiers) cover the prompt clause, the lead-in pairing, and the tool description.
4. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Residual to record (not in scope):** the `apply_patch` description in the same catalog claims "`git apply` cannot create files in a single step", while `git apply` does support new-file diffs. The prompt repeats the claim. The two homes disagree, and the claim costs a model a step when it emits a new-file diff. Reconcile when the seam descriptions are next touched.

**Constraint:** prompt file (`lib/engine/langgraph/prompts/`) and tool catalog (`lib/engine/seams/`) — heavy scope, upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit).

**Related, recorded but not in scope:** no guard detects a destructive commit. Refusing an implement commit whose diff deletes previously committed behavior is a design question (a ticket may legitimately delete code), not a prompt fix; the verify step is the safety net — it re-runs the acceptance criteria and routes a destroyed criterion back to implementation via T21.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `1cd9203` (fix(prompts): the implement role edits existing files, not overwrites them (implement-no-destructive-overwrite/01)). The acceptance criteria were verified against the current tree.
