# `run_command` is not a shell, and the directive must say so

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/harness-evaluation-opencode.md` (harness evaluation, 2026-10-21)

**Blocked by:** None

**What to build:** The implement role's directive says that `run_command` takes a program and its arguments, not a shell line.

**Live evidence (2026-10-21, the harness A/B, arm A run 8, after the per-call directive was corrected to name `run_command`):**

```
[typed-tool-loop] step 0 finish=tool-calls tools=write_file  t=82555ms
[typed-tool-loop] step 1 finish=tool-calls tools=run_command t=4926ms
[typed-tool-loop] step 2 finish=stop       tools=(none)     t=25131ms
  text="The shell is having trouble with pipes. Let me verify the commit state."
  text="FR-1 add(a, b) implementation in src/calc.ts"
```

The directive fix worked — the model reached for `run_command`. It then wrote a command with a pipe in it, the pipe was not interpreted, the command failed, and the model stopped after three steps and reported the implementation as done. The engine refused the proposal: "implement proposal claims ready-for-ci with commit_sha null; no commit was produced by this dispatch". The refusal was correct; the dispatch was wasted.

**Root shape:** `run_command` runs a program with an argument list, directly, with no shell. A pipe, a `&&`, a `;` or a redirection is an argument, not an operator. The tool's description says "The command is run directly, not through a shell, so no argument is ever expanded or split", but the directive — the part the model follows step by step — did not say it, and a model that has spent its life in a shell will write shell syntax by default.

**Acceptance criteria:**

1. The per-call directive says that `run_command` takes a program and its arguments, and names the shell syntax it does not accept: pipes, `&&`, `;`, redirection.
2. The directive says to run separate commands in separate calls rather than chaining them.
3. The tool's own description says the same thing, in the terms the model reads at dispatch time.
4. A test pins the directive's statement.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- A model that has been trained on shell habits will keep writing shell syntax. The directive reduces the frequency; it does not eliminate it.
- The alternative is to offer a command string that a shell interprets, with the policy gate checking the first token. That is what `run_tests` does, and its whitespace splitting is the defect this plan has been fixing. It is a different design, not a parameter.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `f7c87d3` (fix(prompts): run_command is not a shell, and the directive must say so (implement-tool-surface/09)). The acceptance criteria were verified against the current tree.
