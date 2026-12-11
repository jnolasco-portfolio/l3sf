# Bug: engine-path refine can emit the off-engine precondition refusal and terminate at T07

**Found during:** qa-e2e-l3sf (Phase C2, live T06 re-run), 2026-10-16
**Component:** `lib/engine/langgraph/prompts/l3sf-refine.md` (Precondition refusal) + `lib/engine/langgraph/typed-tool-loop.ts` (phase-2 has no tools)
**Severity:** medium-high (terminal T07, misleading reason, wasted model work)
**Environment:** `l3sf resume 01 --feature=todo-app --repo=/tmp/qa-todo-app`, `L3SF_MODEL=Ornith-1.5-35B-A3B-GGUF-Q4_K_M`
**Status:** FIXED (prompt scoping `6e2b54e` + deterministic engine-side guard landed post-sweep)

## Symptom

An **engine** refine invocation — `l3sf resume` / `l3sf dispatch`, the path that
*is* the engine — proposed T07 with a refusal that describes the off-engine
contract:

```
Cannot produce an honest, grounded spec here: the engine tool surface this skill
depends on is absent, so skill_run (required to invoke l3sf-research under
ADR-0017) is unavailable. Per the off-engine contract, research is skipped and
spec.md is not produced from this skill. Re-run under `l3sf run --prompt <text>`
or `l3sf tui`, which expose the engine tool surface and can invoke l3sf-research.
```

Recorded in `/tmp/qa-todo-app/.scratch/todo-app/issues/01-us1-*.md` as
`evt-dispatch-0002`, `transition_id: "T07"`, timestamp
`2026-10-16T21:49:35.449Z`.

The very next invocation of the *same command* on the *same ticket* reached T06:

```
evt-dispatch-0003 | T06 | ready-to-spec -> spec-awaiting-human | 2026-10-16T21:53:42.132Z
reason: In-engine refine with the l3sf-research phase: grounded
external_dependencies, codebase_anchors, and recommendations into the spec. ...
spec_version=3.0.0
```

and its tool-loop trace shows the precondition being satisfied on the wire:

```
[typed-tool-loop] step 2 finish=tool-calls tools=skill_run
                  text="... The audit tail shows a prior `l3sf-refine` run refused ..."
[typed-tool-loop] step 3 finish=tool-calls tools=apply_patch
                  text="The engine tool surface is present — skill_run succeeded and
                        returned a full ResearchArtifact (external_dependencies,
                        codebase_anchors, recommendations, adr_compliance)."
```

So the refusal is a **false positive**: the tool is present and callable, and the
same engine run proves it one attempt later.

## Why it happens

Three facts combine:

1. `lib/engine/langgraph/prompts/l3sf-refine.md:61` instructs the model to decide
   the precondition itself:

   > **Precondition refusal:** When `skill_run` is not exposed by the current
   > harness, refuse before step 4 with a single sentence naming the missing
   > tool and pointing at `l3sf run --prompt <text>` / `l3sf tui`.

   and the same instruction appears again at `:75-81`.

2. `lib/engine/langgraph/typed-tool-loop.ts:231-233` makes the model's
   observation of "no tools" **true by construction** in the finalize turn:

   > Phase 2 — schema-only turn. Tools are absent, so `response_format` is the
   > only structured field on the wire.

3. Refine does not force a tool call in phase 1. `runTypedToolLoop` supports
   `requireToolCall`, but **no caller ever sets it** — `grep -rn requireToolCall lib/`
   matches only `typed-tool-loop.ts` itself. So a refine attempt may execute zero
   tools, fall through to phase 2, observe (correctly) that its current turn has
   no tools, and invoke the precondition clause.

The tool itself is bound: a direct probe of the refine binding prints

```
RoleTooling.tools = ["read_file","search_files","search_content","apply_patch","skill_run","write_todo"]
bound tool keys    = ["read_file","search_files","search_content","apply_patch","skill_run","write_todo"]
skill_run present  = true
```

The prompt's own guardrail — *"Do not echo off-engine phrasing into your `reason`
field"* — did not hold; the model echoed it verbatim.

## Impact

- A fully specifiable ticket leaves the pipeline at the terminal `needs-info`
  state (`lib/state-machine.ts` T07), reporting a cause that is not the real
  cause and pointing the operator at `l3sf run --prompt` / `l3sf tui`.
- The failure is intermittent, so it burns model time before a retry succeeds
  (the successful attempt above needed ~4 minutes and 15+ tool steps) or ends
  the ticket when no retry recovers it.
- The off-engine contract exists to stop *off-engine* callers from fabricating
  provenance. In the engine path it fires against the engine, which inverts its
  purpose.

## Recommendation (partly landed)

Stop asking the model to detect whether it is off-engine; the engine knows.

- **Landed (`6e2b54e`).** The prompt now scopes the check to the tool-calling
  turn and states that a tool-less finalize turn is not a precondition failure.
  Every pattern pinned by `tests/skills/off-engine-guard.test.ts` is preserved
  (`## Preconditions`, `Precondition refusal`, `skill_run`, `l3sf run --prompt`,
  `l3sf tui`, the contract link), so the contract still holds and the guard test
  stays green. A present-but-failing `skill_run` is re-stated as a step-4
  research failure, not a refusal.
- **Follow-up — deterministic guard (recommended).** The landed change is a
  prompt-level mitigation and the trigger is model-dependent, so it cannot be
  proven eliminated by one run. The prior same-day sweep already rewrote this
  family of wording (`ad5f088`) and the false positive recurred. A
  deterministic guard removes the reliance on model compliance: when the engine
  is the caller and a refine envelope proposes T07 with a `reason` that cites
  the off-engine contract, do not apply the transition — treat it as a
  retryable dispatch failure (or a typed `refused`, exit 1, ticket left at
  `ready-to-spec`) instead of a terminal `needs-info`. Acceptance criteria in
  the bug 06 report under "Acceptance criteria (for the follow-up ticket)".
- **R3 (hardening).** Set `requireToolCall: true` for refine. It makes the
  phase-1 no-tool-call shape impossible but does not by itself fix the false
  positive: a model that calls `read_file` and then refuses in phase 2 still
  refuses.

## Why the follow-up was not landed here

The deterministic guard changes T07 decision handling — the same region as
bug 02's fix — and needs its own acceptance criteria (which reason strings,
retry vs typed refusal, retry bounds). Landing it at the end of this sweep
without review would put a new code path on the transition boundary that the
26-row matrix does not cover.

## Acceptance criteria (for the follow-up ticket)

- An engine-path refine run cannot produce a reason that cites the off-engine
  contract (assert on the prompt text, and/or a unit test that a phase-2-only
  envelope for refine is not accepted as an off-engine refusal).
- The off-engine refusal still works when the prompt is loaded by a harness
  without the engine tool surface.

## Links

- `lib/engine/langgraph/prompts/l3sf-refine.md:11,27,61,75-81,83-91`
- `lib/engine/langgraph/typed-tool-loop.ts:128-145` (`requireToolCall`),
  `:220-229` (guard), `:231-255` (phase 2 has no tools)
- `lib/engine/langgraph/subgraphs/refine.ts:170-178` (call site, no
  `requireToolCall`)
- `skills/l3sf-refine/schemas.ts:35` (`RoleTooling.tools` includes `skill_run`)
- `skills/l3sf-refine/tools-bind.ts:8` (`roleTools = bindTools(RoleTooling.tools)`)
- `docs/agents/off-engine-skill-contract.md:19-23,70` (the contract this
  refusal implements)
- Evidence: `evt-dispatch-0002` (T07) vs `evt-dispatch-0003` (T06) in
  `/tmp/qa-todo-app/.scratch/todo-app/issues/01-us1-*.md`; trace in
  `/tmp/opencode/runC.err`
- Related: `bug-reports/01-l3sf-research-executor-not-wired.md` (the same
  refusal family; bug 01 was the real missing binding)

## Resolution — deterministic guard landed

The follow-up recommended above was implemented after the sweep, per operator
decision (`retry_with_corrective`, budget 1, then reject).

- `lib/orchestrator-decide.ts` gains a Step 4a guard in `decideTransition`:
  when the resolved transition is T07, the envelope's `agent` is `l3sf-refine`
  (or `l3sf-research`), and `reason` matches the off-engine vocabulary
  (`off-engine`, `engine tool surface`, `not exposed by the current harness`,
  empty/absent `skill_run`, …), the decision returns `retry_with_corrective`
  with `retryBudget: 1` instead of applying T07. The existing corrective loop in
  `lib/engine/verbs/dispatch.ts` re-dispatches Refine once with the new
  `corrective-refine-off-engine-refusal.md` prompt and re-decides; a second
  occurrence becomes a terminal rejection, so the ticket cannot loop and is not
  parked at `needs-info` on a false positive.
- The prompt mitigation (`6e2b54e`) is retained; the guard is the deterministic
  backstop.
- Tests: four cases in `tests/orchestrator-decide.test.ts` — off-engine reason →
  retry; second off-engine phrasing (empty tool surface) → retry; genuine thin
  ticket → T07 still applies; non-Refine role → guard does not fire.
- Acceptance criteria above: the first is met by the guard (an engine-path
  refine citing the off-engine contract is no longer accepted as a T07). The
  second (the refusal still works under a non-engine harness) is unaffected —
  the guard only runs inside `decideTransition`, which only the engine calls;
  the off-engine bridge never reaches it.
- Known limitation: the guard matches on refusal wording, so a novel phrasing
  that avoids every marker would still slip through. `requireToolCall: true` for
  refine (R3 above) closes the "no phase-1 tool call" shape deterministically and
  remains the stronger fix for the root cause; left as a separate decision
  because it changes the refine loop contract.
