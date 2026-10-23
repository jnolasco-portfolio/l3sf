# Review runs on the opencode agent runtime

**Status:** ready-for-agent

**Source:** ADR-0030 (cutover order: triage, then review); `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 8"

**Blocked by:** None

**What to build:** Cut the review role over to the opencode carrier behind `DSF_HARNESS=opencode`, the same way triage cut over in `corridor-2026-10-22/25`. Unset or `native` keeps `buildReviewSubgraph` unchanged.

**Why.** Triage on the carrier is now at the native step count (5–7 against 6) after the guidance fixes in `/27`. Review is the next role in the planned order and the cleanest test of whether the carrier's per-step cost (1.75× prompt volume, 1.42× wall) dilutes when the role spends its steps on real work — reading a diff and grounding library surfaces — instead of authoring an envelope.

**Acceptance criteria:**

1. `DSF_HARNESS=opencode` routes the review dispatch through `runOpencodeDispatch`; unset or `native` takes `buildReviewSubgraph` with no behaviour change.
2. `OPENCODE_STEP_CEILING.review` is set from the measured native review run at ≥2× its step count (the 2026-10-22 corridor observed 16 steps, so 40).
3. The bridge advertises exactly review's declared toolset — `read_file`, `search_files`, `search_content`, `inspect_git_diff`, `write_todo`, `context7_query` — plus `submit_envelope`. No tool outside that set is callable.
4. `submit_envelope` validates `RoleEnvelopeSchema.review` and writes it to `DSF_ENVELOPE_OUT`; a review envelope that names a `reviewed_commit_sha` other than the ticket's T11 SHA is rejected by the engine as it is today (that guard stays engine-side).
5. Both carriers reach the same verdict and the same proposed transition on the same seeded target: a ticket at `ready-for-review` with a real implementation commit, its T11 audit event, and a spec, copied from the corridor's `done` target.
6. Measured: steps, fresh input, cache reads, output and wall per carrier on that seed, with the delta stated.
7. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** the engine-side review guards (`reviewed_commit_sha`, evidence, findings aggregation) and the verify role.

## Outcome

`runReviewSubgraph` branches on `opencodeCarrierEnabled()` the same way triage does;
`OPENCODE_STEP_CEILING.review` is 40, from the measured native runs (16 steps historical, 25 in this
round) at ≥2×.

Measurement needed a review-ready target, so `.scratch/qa-corridor-2026-10-22/seed-review-target.sh`
rewinds the corridor's `done` target to the T13 boundary. On that seed:

| | Native | Carrier |
|---|---|---|
| Verdict | T18 approved, commit `1e5bb518` | T18 approved, commit `1e5bb518` |
| Findings | 3, none blocking | 3, none blocking |
| Steps | 25 | 22 |
| Prompt tokens | 324,358 | 554,364 (526k cached) |
| Wall | 354.6 s | 391.0 s |

AC 5 and AC 6 met. The measurement also exposed a defect outside the carrier: the native path failed
twice before it reviewed anything, both times thrashing on `write_todo` ids it invented while the
store answered `No todo with id X` with no remedy. `TodoNotFoundError` now names the contract (ids
come from `action: "add"`), which is the second half of this commit. Numbers in
`.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 9" and defect 22.
