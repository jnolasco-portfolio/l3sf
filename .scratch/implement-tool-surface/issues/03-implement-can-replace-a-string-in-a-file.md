# The implement role can replace a string in a file

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 2)

**Blocked by:** None

**What to build:** The implement role can replace an exact string in an existing file, without the diff context having to match. When the replacement cannot be made, the tool says why.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`, ticket 05):** seven of the dispatch's thirty-nine steps were `apply_patch` failures, and the role's own words trace the cause:

```
[typed-tool-loop] step 9  finish=tool-calls tools=apply_patch
  text="Let me fix the patch — I duplicated the `join` import."
[typed-tool-loop] step 10 finish=tool-calls tools=apply_patch
  text="`__dirname` isn't available in ESM. Let me check the exact file content and use a proper ESM path resolution."
[typed-tool-loop] step 16 finish=tool-calls tools=apply_patch
  text="Let me look at the exact catch-all section."
[typed-tool-loop] step 17 finish=tool-calls tools=apply_patch
  text="The catch-all middleware runs for every path, so `express.static` must be registered **before** it."
[typed-tool-loop] step 18 finish=tool-calls tools=write_file
  text="The patch keeps failing on the context match. Let me just rewrite the whole file."
[typed-tool-loop] step 28 finish=tool-calls tools=apply_patch
  text="Found the bug — it's in my **test**, not the implementation."
```

`apply_patch` is git-apply: the hunk's context lines must match the file exactly, including line endings and surrounding blank lines. A model writing a hunk from memory gets the context wrong, and the failure is a wall of diff text rather than a statement of what was expected.

The role's fallback was to rewrite the whole file with `write_file` — the more destructive operation — which is how a 40-line change became a whole-file replacement.

**Root shape:** the tool surface offers exact-context patching and whole-file replacement, and nothing in between. A change to one expression inside a file has no tool that fits it.

**Acceptance criteria:**

1. An `edit_file` tool replaces an exact string in an existing file.
2. The tool reports why it could not: the string is not in the file, or it appears more than once. It does not guess which occurrence was meant.
3. The tool writes only the changed file. It does not rewrite the whole file from a model's memory, which is what the `write_file` fallback did.
4. The replacement is exact: the text around the replaced string is untouched.
5. The tool is bound in the engine's wired catalog, and the implement role declares it.
6. The implement role's prompt names the tool and says when to reach for it.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The string must match exactly, including its whitespace. A model that mis-remembers the indentation still fails — it just fails with a shorter message than a diff does.
- There is no fuzzy or line-range variant. A model that knows the line but not the text has to read the file first.
- The tool is not a patch. It cannot express an insertion that has no anchor, or a deletion of a range.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `96543dd` (fix(engine): the implement role can replace a string in a file (implement-tool-surface/03)). The acceptance criteria were verified against the current tree.
