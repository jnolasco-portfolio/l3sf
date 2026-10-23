# Refine runs on the opencode agent runtime, and it brings the research phase with it

**Status:** ready-for-agent

**Source:** ADR-0030 (cutover order: triage, review, verify, then refine); `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 10"

**Blocked by:** None

**What to build:** Cut the refine role over to the opencode carrier behind `DSF_HARNESS=opencode`, and make the bridge able to serve refine's three tools it does not have yet: `write_file`, `apply_patch` and `skill_run`.

**Why.** Refine is the first role that writes (`spec.md`) and the first that calls another role (`skill_run('dsf-research')`). Both are the parts of the carrier that no earlier role exercised: the bridge has no mutating tool and no role-calling tool. Research runs nested inside refine, so research cuts over with it — the research role has no other entry point.

**Acceptance criteria:**

1. `DSF_HARNESS=opencode` routes the refine dispatch through `runOpencodeDispatch`; unset or `native` takes `buildRefineSubgraph` with no behaviour change.
2. The bridge serves `write_file` and `apply_patch` with the same bodies the in-process catalog uses (`lib/engine/seams/tools.ts`), confined to the role's workspace. A path outside the workspace is refused by the workspace seam, as it is natively.
3. The bridge serves `skill_run` for `dsf-research` by running the research role as a nested carrier dispatch in the same workspace, and returns the `ResearchArtifact` the native path returns — the same four arrays, unwrapped from the same synthetic envelope shape.
4. The research role's submission is validated against `ResearchArtifactSchema` before it is accepted. A malformed artifact is a rejection inside the research agent's own loop, not a failed refine dispatch.
5. The synthetic research envelope and its unwrapper live in one module (`lib/engine/research-artifact.ts`), used by the native path and the bridge, so the two cannot drift.
6. `OPENCODE_STEP_CEILING.refine` and `.research` are set from measured native runs at ≥2× the longest legitimate observation.
7. Both carriers reach the same verdict and the same proposed transition on the same seed, and the spec each produced is compared.
8. Measured: steps, fresh input, cache reads, output and wall per carrier, for the refine dispatch and its nested research dispatch.
9. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** the implement role (it writes source files and commits; its own slice), the merge role, and the `ci` subgraph, which is deterministic and has no model loop.

## Outcome

The bridge now serves the three tools refine needs and did not have: `write_file` and `apply_patch`
through the same workspace seam the in-process path uses, and `skill_run` for `dsf-research`, which
runs the research role as a nested carrier dispatch in the same workspace and returns the same
`ResearchArtifact` the native path returns. The research role has no envelope of its own, so the
bridge gives it a `submit_research_artifact` sink validated against `ResearchArtifactSchema` inside
the research agent's own loop, and wraps the artifact in the synthetic envelope the native path
produces. The envelope shape and its unwrapper live in `lib/engine/research-artifact.ts`, used by
both paths.

Seed: the corridor target driven to `ready-to-spec` by one triage dispatch, then copied. Both
carriers ran refine on identical copies.

| | Native (attempt 2) | Native (attempt 3) | Carrier |
|---|---|---|---|
| Verdict | T06 `spec-awaiting-human` | T06 `spec-awaiting-human` | T06 `spec-awaiting-human` |
| Spec | 18 elements, v1/v1 | 18 elements, v1/v1 | 18 elements, v1/v1 |
| Steps (research + refine) | 5 + 11 | 7 + 14 | 10 + 18 |
| Prompt tokens | 131,543 | 192,498 | 474,598 |
| Wall | 285.2 s | 249.9 s | 405.4 s |

AC 1–9 met. The delta is larger than review's and verify's — 1.42× the wall clock, 2.5–3.6× the
prompt volume — because a nested dispatch carries its own system prompt, agent file and dispatch
directory, and refine is the role that pays it. Numbers in
`.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 11".
