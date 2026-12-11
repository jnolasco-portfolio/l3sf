# Bug: `l3sf-research` execute is never wired, so live refine always refuses T07

**Found during:** qa-e2e-l3sf (Phase C2/D), 2026-10-16
**Component:** `lib/engine/langgraph/skill-executors.ts` (`SKILL_ROLES`, `executorFor`)
**Severity:** high
**Environment:** engine dispatch (`l3sf dispatch`/`l3sf resume`) on `/tmp/qa-todo-app`, `L3SF_MODEL=Ornith-1.5-35B-A3B-GGUF-Q4_K_M`

## Symptom

A `ready-to-spec` ticket that passes triage (T02) and is dispatched for refine
lands at `needs-info` (T07) instead of `spec-awaiting-human` (T06). Ticket 06
audit:

```
T07 | Refine could not produce an honest spec. The in-engine research phase (ADR-0017) failed:
skill_run('l3sf-research') returned 'skill l3sf-research execute is not wired yet:
its LangGraph subgraph migration (tickets 04-10) supplies the real body'.
```

Every live refine on a spec-less feature hits this: the refine prompt
(`lib/engine/langgraph/prompts/l3sf-refine.md` step 4) is required to call
`skill_run('l3sf-research', ...)`, and "If `skill_run` fails, propose `needs-info`
(T07)".

## Root cause

`ensureRuntimeSkillExecutorsWired` swaps each registered skill's stub body for a
role-subgraph adapter via `bindSkillExecutors(executorFor)`. `executorFor` maps a
skill name through `SKILL_ROLES`:

```ts
const SKILL_ROLES = { triage, refine, implement, review, verify, merge, ci };
```

`registerRuntimeSkills()` (`lib/engine/seams/skill-registry.ts:104`) registers
**eight** skills — the seven above plus `research`. Two mismatches compound:

1. `SKILL_ROLES` has no entry for the research role, so `executorFor("l3sf-research")`
   returns `undefined` and `bindSkillExecutors` leaves the skill on its
   `stubExecute("l3sf-research")` body.
2. The research skill is registered under the name `"l3sf-research"`
   (`skills/l3sf-research/schemas.ts:90`) while every other runtime skill is
   registered under its bare role name (`"triage"`, `"refine"`, ...). Any future
   map key must use `"l3sf-research"`, not `"research"`.

Runtime confirmation (after `ensureRuntimeSkillExecutorsWired()`):

```
triage      -> loaded; execute is AsyncFunction
refine      -> loaded; execute is AsyncFunction
research    -> load threw: no skill registered under 'research'
l3sf-research-> loaded; execute threw: skill 'l3sf-research' execute is not wired yet ...
```

The stale comment on the module ("swaps the six registered stub executes") shows
the map was never updated when research was registered.

## Impact

- ADR-0017 is not satisfied: the research phase cannot run in-engine, so refine
  cannot produce a spec for any ticket lacking a durable `spec.md`.
- T06 is unreachable live on a fresh feature except through the ADR-0020
  spec-probe fast-forward, which itself requires a durable `spec.md` — a
  chicken-and-egg for the normal authoring flow.
- The whole T06→T29 chain is blocked live for fresh tickets.
- No test pins executor coverage, so the omission passes CI.

## Fix

1. Add `"l3sf-research": "research"` to `SKILL_ROLES`.
2. In `adaptSkillToSubgraph`, handle the research result shape: the research
   subgraph returns a synthetic envelope whose `output_artifacts[0].content` is
   the JSON `ResearchArtifact` (`lib/engine/dispatch.ts:860-892`), not an
   `ANALYSIS_SLOT` value. Return the parsed artifact for `role === "research"`.
3. Add a regression test asserting every registered runtime skill has a bound
   executor (no skill left on `stubExecute`).

## Acceptance criteria

- `loadSkill("l3sf-research").execute` is the subgraph adapter, not `stubExecute`.
- A regression test enumerates the registry and fails if any registered skill is
  unbound after `ensureRuntimeSkillExecutorsWired()`.
- Full suite and `tsc --noEmit` stay green.

## Links

- `lib/engine/langgraph/skill-executors.ts:23-34,100-115`
- `lib/engine/seams/skill-registry.ts:99-110`
- `lib/engine/dispatch.ts:295,817-894`
- `docs/adr/0017-research-phase-sub-skill.md`, `docs/adr/0026-llama-cpp-primary-inference-runtime.md:93`

## Resolution

Fixed in `a49ec5b` (`fix(engine): bind a subgraph executor for l3sf-research`).

- `SKILL_ROLES` gains `"l3sf-research": "research"`.
- `adaptSkillToSubgraph` unwraps the research subgraph's synthetic envelope
  (`output_artifacts[0].content` → `ResearchArtifact`) instead of reading a
  non-existent `ANALYSIS_SLOT`.
- `unboundRuntimeSkillNames()` is exported and pinned by
  `tests/engine/langgraph/skill-executors.test.ts`, which fails the build if any
  registered runtime skill is left on `stubExecute`.

Runtime confirmation: with the fix, `loadSkill("l3sf-research").execute` is the
adapter and the seam reports zero unbound runtime skills (the probe that
previously threw is in this directory as `probe-research.ts` / `probe-research2.ts`).

**Not verified live.** Confirming T06 through a real research round needs a
successful live refine, which bug 04 also blocks; see the report's Phase C2 row.

## Live verification (2026-10-16)

`l3sf resume 01 --feature=todo-app --repo=/tmp/qa-todo-app` reached T06:

```
evt-dispatch-0003 | T06 | ready-to-spec -> spec-awaiting-human | 2026-10-16T21:53:42.132Z
reason: In-engine refine with the l3sf-research phase: grounded
external_dependencies, codebase_anchors, and recommendations into the spec. ...
spec_version=3.0.0, acceptance_criteria_version=1.1.0
```

The tool-loop trace (`L3SF_TRACE_TOOL_LOOP=1`) shows the previously-stubbed call
succeeding:

```
[typed-tool-loop] step 2 finish=tool-calls tools=skill_run
[typed-tool-loop] step 3 finish=tool-calls tools=apply_patch
   text="The engine tool surface is present — skill_run succeeded and returned a
         full ResearchArtifact (external_dependencies, codebase_anchors,
         recommendations, adr_compliance)."
```

Before the fix, the same call returned
`skill l3sf-research execute is not wired yet ...` and every live refine ended at
T07. The durable spec advanced to `spec_version 3.0.0` with the research
sections populated.
