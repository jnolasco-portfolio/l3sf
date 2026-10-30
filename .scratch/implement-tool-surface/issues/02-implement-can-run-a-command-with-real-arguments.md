# The implement role can run a command with real arguments

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 2)

**Blocked by:** None

**What to build:** The implement role can run an allowlisted binary with a real argument list, without the arguments being split on whitespace and without writing a script file to work around it.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`, ticket 05):** the implement dispatch's own trace, over six of its thirty-nine steps:

```
[typed-tool-loop] step 22 finish=tool-calls tools=write_file
  text="The shell is mangling my inline code. Let me write a temp script."
[typed-tool-loop] step 23 finish=tool-calls tools=run_tests text=""
[typed-tool-loop] step 24 finish=tool-calls tools=write_file
  text="The diag shows the resolution works correctly for `.scratch/`. But the test error shows
        `/tmp/public/index.html`, meaning `repoRoot` resolved to `/tmp`."
[typed-tool-loop] step 25 finish=tool-calls tools=write_file text=""
[typed-tool-loop] step 26 finish=tool-calls tools=run_tests text=""
[typed-tool-loop] step 27 finish=tool-calls tools=run_tests,run_tests
  text="The `;` is being passed to node. Let me run separately."
```

`run_tests` splits its command on whitespace, so `node -e "console.log(1)"` reaches node with the literal argument `"console.log(1)"` — quotes included. The role could not pass a quoted argument, so it wrote a temporary script, ran it, read the output, and deleted the script. Four of those helper files (`_diag.mjs`, `_diag2.mjs`, `_diag3.mjs`, `_audit_append.mjs`) were still in the target tree at the end of the sweep, and the operator had to remove them.

**Root shape:** the tool surface has one command runner and it takes a string. A string cannot carry an argument with a space, a quote, or a semicolon, so every such invocation needs a script file on disk. The temp file then has to be cleaned up, and a cleanup failure leaves the tree dirty.

**Acceptance criteria:**

1. A `run_command` tool runs an allowlisted binary with an argument list. The arguments reach the process exactly as given: a quoted argument keeps its spaces, a semicolon is a character and not a separator.
2. The tool refuses a binary outside its allowlist, whatever the policy gate says. A repository with no `policy` section gets the allow-all gate, so the tool's own allowlist is the only floor.
3. The policy gate sees the full command signature, so an allowlist entry like `npm test` still means `npm test` and not every `npm` invocation.
4. The tool is bound in the engine's wired catalog, and the implement role declares it.
5. The implement role's prompt names the tool and says when to reach for it.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The allowlist is a floor, not a sandbox. An allowlisted interpreter can run anything it can read. The tool's value is that a routine invocation no longer needs a file on disk, not that the role is contained.
- The command runs with the workspace as its working directory and inherits the environment. There is no per-command environment override.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `febc368` (fix(engine): the implement role can run a command with real arguments (implement-tool-surface/02)). The acceptance criteria were verified against the current tree.
