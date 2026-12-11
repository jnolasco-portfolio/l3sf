# Triage runs on the opencode agent runtime behind `L3SF_HARNESS`

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/25` — triage dispatches now run through the opencode carrier instead of the native loop.


**Source:** ADR-0030, slice 2 of the migration

**Blocked by:** `corridor-2026-10-22/24` (the bridge must serve a role dispatch first)

**What to build:** A second carrier for the triage role. `L3SF_HARNESS=opencode` spawns `opencode run --agent l3sf-triage` in the role's workspace with a per-dispatch config, reads the envelope the bridge wrote, and returns it. Unset or `native` keeps the current subgraph path unchanged.

**Why.** The hand-built loop is a second implementation of what the harness already does, and its defects are guard-calibration defects. Triage is the cheapest role to prove the carrier on: four tools, one envelope, a 10-step corridor run.

**Acceptance criteria:**

1. `L3SF_HARNESS=opencode` routes the triage dispatch through the new carrier. `L3SF_HARNESS` unset, or `native`, takes the existing `buildTriageSubgraph` path with no behaviour change.
2. The per-dispatch config and agent definition are written outside the workspace (a per-thread project directory under the system temp dir) and passed with `OPENCODE_CONFIG`, so the pinned checkout and the target repo stay untouched. It contains:
   - an agent file `.opencode/agents/l3sf-triage.md` whose body is the prompt's system sections from `lib/engine/langgraph/prompts/l3sf-triage.md`, `mode: primary`, `steps` equal to the role's ceiling, and `permissions` denying the builtin `read`, `glob`, `grep`, `shell`, `edit`, `webfetch`, `websearch`, `skill`, `subagent` and `question` actions so only the bridge's tools are reachable (`execute` stays allowed — it is how the bridge's tools are called);
   - `mcp.l3sf` as a local stdio server pointing at `bin/l3sf-mcp.ts`, with `cwd` set to the workspace root and `environment` carrying `L3SF_DISPATCH_ROLE`, `L3SF_ENVELOPE_OUT`, and the workspace root.
3. The spawn is `opencode run --standalone --agent l3sf-triage --format json <prompt>`, with `--model` passed when `L3SF_OPENCODE_MODEL` is set, `cwd` set to the dispatch directory, `PWD` set to the same, and no `--session` (a reused L3SF thread id can resolve to a session from a deleted dispatch project, which fails with `Agent not found`). The prompt is the same rendered prompt the native path sends.
4. The ndjson stream is consumed: `step_finish` gives per-step input/output/cache tokens, `tool_use` gives the call and its status, `error` is surfaced. `L3SF_TRACE_TOOL_LOOP=1` prints one line per step with `in=`, `out=`, `cache_read=` and `reason=`, plus one line per tool call, so the two carriers are compared on the same instrument.
5. The envelope is read from `L3SF_ENVELOPE_OUT` and validated against `RoleEnvelopeSchema.triage`. A missing file is a `DispatchError` naming the role and the absence of `submit_envelope`; an invalid envelope is a `DispatchError` carrying the Zod issues. Neither is a null envelope.
6. The dispatch's workspace, policy gate and pinned-checkout resolution are the same seams the native path uses — the carrier changes who runs the loop, not what the role may touch.
7. Corridor comparison: one ticket, triage (T02) run on both carriers. Same verdict and same proposed transition. Report steps, input tokens and wall clock for both, measured.
8. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** the other roles, deleting the native path, and any change to the triage prompt's content.
