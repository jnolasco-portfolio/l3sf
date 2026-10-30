# The tool loop stops a role that is stuck

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/harness-migration-plan.md` (Phase 1 — the anti-thrash detector and the tool-call precondition)

**Blocked by:** None

**What to build:** The tool loop ends a run that is stuck, and says why. Three detectors — the same call repeated, one tool called over and over, and consecutive tool failures — plus a per-role wall-clock budget, plus a precondition that the role actually called a tool. Each refusal names the tool and the count.

**Live evidence (2026-10-21, the harness A/B against the todo-app's FR-3 ticket):** the failures were measured, not imagined.

```
DSF's own harness, one run:   write_file | write_file | write_file | ... (40 consecutive)
opencode carrying DSF's protocol: read read read glob glob read read shell shell shell ... (28 consecutive)
```

And the run that landed a green commit took 283-314 s across 24 steps. The runs that thrashed took 991-1315 s across 40 steps. The ratio is 3.5x for the same ticket.

**Root shape:** the tool loop has one limiter — the 40-step ceiling — and it says nothing about WHY a run ended. A role that calls the same tool forty times and a role that runs out of steps while making progress produce the same refusal, and the operator has to read the whole trace to tell them apart.

**An honest note on what these guards are for.** DSF's correctness guards already caught every failure in the A/B: the T11 newness guard refused the fabricated SHA `b7f3c2a`, and the "no commit was produced" guard refused the null one. Nothing was corrupted. What the guards did not do was fail FAST. These detectors make a failure cost minutes instead of twenty, and they put the diagnosis in the refusal instead of leaving it to be inferred from a step count.

**Acceptance criteria:**

1. The detectors are pure functions over the tool phase's steps array, in the shape of the existing `isWriteTodoLoopExhausted`. Every one is testable against a fixture trace with no live model.
2. **D1 — the same tool with the same argument fingerprint, three times in a row.** The refusal names the tool, the count, and the arguments. The arguments are truncated in the refusal line: a `write_file` fingerprint is the whole file body, and a thrashing `write_file` would otherwise put a multi-kilobyte string into the audit trail and the CLI.
3. **D1b — one tool called eight times in a row, whatever the arguments.** A role rewriting the same script with slightly different content defeats D1; this catches it. The count is CALLS, not steps: a model that emits eight `write_file` calls in one response is as stuck as one that emits eight steps of them.
4. **D1b applies only to the tools that change or run something.** A repo scan is eight `read_file` calls and is not a thrash; eight `write_file` calls is. The detector reads nothing that does not change state.
5. **D2 — three consecutive steps whose tool result is an error.** The refusal names the tool. The run counts consecutive error STEPS: a role alternating two failing tools is as stuck as one hammering a single tool, and keying the run on the tool name would let it through.
6. **D2 reads the SDK's own failure shape.** A client-executed tool that throws produces a step content part of type `tool-error`, not a `tool-result` whose output says `error-text`. The `tool-result` shape belongs to provider-executed tools, and a detector that reads only that one sees no failures at all against DSF's tools, because every DSF tool is client-executed.
7. **D3 — the tool phase produced no tool call at all.** A role whose first step is a tool call and which produced none planned and stopped. The refusal is a typed `DispatchError` with its own code, `TOOL_PHASE_NO_TOOL_CALL`, so the verb surfaces it as itself rather than as the generic `DISPATCH_FAILED`.
8. The per-role wall-clock budget is sized from the measured curve, not guessed: implement 600 s, refine 600 s, verify 600 s, research 600 s, review 300 s, triage 180 s, ci 300 s. The sizing rule is one rule: a budget must never fire on a legitimate run. The implement budget sits above a legitimate run (314 s) and below a thrashing one (991 s); the verify budget is 600 s rather than 450 s because a forty-step verify was observed at 676 s and nothing says whether it was legitimate. There is no `merge` entry: the merge role runs no tool loop, so a merge budget could never fire.
9. The budget is overridable per role through `DSF_TOOL_LOOP_BUDGET_MS_<ROLE>`. A budget of zero disables the guard. The override must be a plain decimal number of milliseconds: `1e9` and `600_000` are rejected and the table default applies, because `parseInt("1e9")` is 1 — a one-millisecond budget — and a silently-wrong budget is worse than no override.
10. A tripped guard refuses the dispatch BEFORE the parse phase, and the refusal is a typed `DispatchError` carrying the trigger, the tool, the count, and the commit-call count. The refusal is BUILT by a pure function over the steps, so each branch is unit-testable on its own.
11. The error guard is checked BEFORE the repeated-call guard. A tool that keeps failing makes the model retry it with the same arguments, so the repeated-call detector fires on the SYMPTOM of the error detector. "the tool failed three times" is the actionable diagnosis.
12. A dispatch that already LANDED its commit is exempt: the work is done, and a guard must not discard it. "Landed" means the call produced a successful result — a `create_commit` that threw (a policy denial, a gate refusal) did not do the work and does not exempt anything.
13. **The tool loop ends when the commit lands, not when it is attempted.** A `create_commit` that threw must not end the tool phase: ending it there hands the run straight to the parse phase, where the role produces an envelope claiming a commit that does not exist, and the anti-thrash guards never get to see the run that got there.
14. `write_todo` is exempt from the repeated-call and storm detectors. It has its own dedicated budget (`WRITE_TODO_LOOP_LIMIT`) and a RECOVERABLE path: when it trips, the parse phase runs with a directive telling the role to write the spec directly. A hard refusal would preempt that recovery.
15. `git_status`, `list_files` and `list_artifacts` are exempt from the repeated-call detector. `git_status` was added to DSF's surface precisely because the role asks for the tree's state again and again; three identical calls to it are a role checking, not a role stuck.
16. The role that must call a tool is named on every role whose first step is a tool call: triage, research, refine, implement, review, verify. The `ci` role's tool loop is an EXPLAIN step over a deterministic result and is exempt.
17. Every detector's threshold is a named constant, not a literal at the call site.
18. **The new test file is in the npm test script.** The script enumerates the test files explicitly, so a file nobody adds to the list never runs and CI stays green over an unexercised feature. A test asserts the script and the files on disk agree, in both directions, so a new test file cannot be silently omitted again.
19. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The "no progress" detector is not implemented.** The stability plan's T10 named a third predicate — N steps with no `write_file`, `apply_patch`, `edit_file`, or `create_commit` call. It is deliberately left out here: the legitimate implement run spent its first steps reading before it edited, and no measurement says how many. A threshold picked from one run would kill legitimate runs. The storm detector covers the measured cases instead.
- **D3 catches only a total absence of tool calls.** A role that calls a tool and then stops in the middle of its procedure is caught by the correctness guards (it claims a commit it did not make), not by D3.
- **A prose-refusal role can now fail hard instead of refusing.** The research prompt tells the role to refuse with a single sentence when `context7_query` is absent. If that refusal is the first thing the model emits, `requireToolCall: true` turns it into `TOOL_PHASE_NO_TOOL_CALL`. In practice the ticket read precedes the refusal, so the risk is low, but the failure mode changed.
- **The budget is a wall-clock budget, not a token budget.** The wall clock is what the operator pays, but two runs of the same length can differ by an order of magnitude in tokens.
- **The wall-clock budget is only enforced where the step's `performance.stepTimeMs` is populated.** A step without a performance block contributes zero, so a provider that does not report the timing is effectively unbudgeted.
- **Naming the role on triage and research changed two other lookups.** `getOpenAIOutputLimit(role)` now consults `DSF_OPENAI_MAX_OUTPUT_TOKENS_TRIAGE` and `_RESEARCH` for those two roles, which they did not before. The defaults are unchanged.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
