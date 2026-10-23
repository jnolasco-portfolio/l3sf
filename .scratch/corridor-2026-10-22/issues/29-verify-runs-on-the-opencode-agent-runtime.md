# Verify runs on the opencode agent runtime

**Status:** ready-for-agent

**Source:** ADR-0030 (cutover order: triage, then review, then verify); `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 9"

**Blocked by:** None

**What to build:** Cut the verify role over to the opencode carrier behind `DSF_HARNESS=opencode`. Unset or `native` keeps `buildVerifySubgraph` unchanged.

**Why.** Triage and review are both at the carrier and both landed with the same verdict on both. Verify is the next role in order and the one that exercises the carrier's riskiest tool (`run_command`) against real commands — the corridor found three calls that passed the whole command line as the binary (`{"command":"uname -s"}`), which is exactly the failure mode the carrier guidance needs to prevent.

**Acceptance criteria:**

1. `DSF_HARNESS=opencode` routes the verify dispatch through `runOpencodeDispatch`; unset or `native` takes `buildVerifySubgraph` with no behaviour change.
2. `OPENCODE_STEP_CEILING.verify` is set from the measured native runs at ≥2× the longest legitimate observation (the 2026-10-22 corridor recorded 27 steps, so 60).
3. The bridge advertises exactly verify's declared toolset — `read_file`, `search_files`, `search_content`, `run_tests`, `run_typecheck`, `run_command`, `read_artifact`, `write_todo` — plus `submit_envelope`. No tool outside that set is callable.
4. `submit_envelope` validates `RoleEnvelopeSchema.verify` and writes it to `DSF_ENVELOPE_OUT`.
5. The carrier guidance explicitly names the `run_command` shape (`{"command":"node","args":["--version"]}`) because the prompt itself warns about the three-command-line-as-binary failure this run is meant to expose.
6. Both carriers reach the same verdict and the same proposed transition on a shared verify-ready seed.
7. Measured: steps, fresh input, cache reads, output and wall per carrier.
8. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** the engine-side verify guards (`commit_sha`, acceptance-criterion coverage) and the merge role.

## Outcome

`runVerifySubgraph` branches on `opencodeCarrierEnabled()`; `OPENCODE_STEP_CEILING.verify` is 60
(2.2× the corridor's 27-step native run).

The seed was built by the pipeline, not rewound: refine → spec gate → implement → CI → review
(T19, blocked) → gate → implement → CI → review (T18 approved). The first implement attempt hit its
1800 s wall budget at 62 steps; the documented `DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT` override let the
second attempt land. The commit under verification is `431afbf2`.

The first carrier run found the bridge advertising `run_tests`, `run_typecheck` and `run_command`
with no body for any of them: every criterion came back `blocked` and the role reported it
correctly. The three bodies now live in `lib/engine/seams/tools.ts` and both the in-process catalog
and the bridge call them (defect 23), and the carrier guidance names the `run_command` shape
(defect 24).

Measured on the identical seed:

| | Native | Carrier |
|---|---|---|
| Verdict | T20 `passed`, commit `431afbf2` | T20 `passed`, commit `431afbf2` |
| Criteria | AC-1..AC-7 passed | AC-1..AC-7 passed |
| Steps | 18 | 26 |
| Prompt tokens | 245,299 | 644,910 (611k cached) |
| Wall | 193.3 s | 216.0 s |

AC 1–8 met. Numbers in `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 10", defects 23 and 24.
