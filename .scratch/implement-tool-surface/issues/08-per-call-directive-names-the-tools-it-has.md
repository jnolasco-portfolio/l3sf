# The implement role's per-call directive names the tools it actually has

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/harness-evaluation-opencode.md` (harness evaluation, 2026-10-21)

**Blocked by:** None

**What to build:** The implement role's per-call directive names the tools the role has, and stops describing a tool that does not exist.

**Live evidence (2026-10-21, the harness A/B, arm A — DSF's own harness on a one-line task):** eight runs, none of which landed a commit. One signature is forty consecutive `write_file` steps:

```
[typed-tool-loop] step 39 finish=tool-calls tools=write_file text="Let me run the script I created."
[typed-tool-loop] step 38 finish=tool-calls tools=write_file text="Let me run the script I created."
[typed-tool-loop] step 37 finish=tool-calls tools=write_file text="The shell seems to be having issues. Let me try again."
```

Every step wrote a file. The model was trying to run a script it had written, and the directive never told it how.

**Root shape:** the per-call directive is the part of the prompt the model follows step by step, and it was never updated when the tool surface changed.

- It names only `run_tests` and `run_typecheck` for running anything. `run_command` — the tool that takes a real argument list and can run a script — was in the allowlist but not in the directive. A model following the directive wrote a script and reached for `run_tests`, which splits its command on whitespace and cannot run one.
- Step 1 still says "There is no `edit` or `edit_file` tool; pick between `apply_patch` and `write_file`". `edit_file` was added to the role's surface and to the allowlist, and the directive was not updated.

**Acceptance criteria:**

1. The per-call directive names `edit_file`, and no longer says the tool does not exist.
2. The per-call directive names `run_command`, and says when to reach for it: a command that is not the repository's test script, or a command whose argument carries a space, a quote, or a semicolon.
3. The directive and the allowlist agree on the role's tool set. A test asserts that every tool the directive names is in the allowlist, and that no tool the directive says does not exist is in the allowlist.
4. The directive's guidance is not a paragraph: the tool it names for each step is the tool the model should call.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The directive is still prose. A model that ignores it can still get lost; the anti-thrash detector is the backstop for that, and it is a separate change.
- The directive does not name `git_status` or `append_audit` as steps, only in the allowlist. Whether a step or an aside is the right shape for those is a question the harness evaluation raises and does not answer.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `5f23c86` (fix(prompts): the implement role's per-call directive names the tools it actually has (implement-tool-surface/08)). The acceptance criteria were verified against the current tree.
