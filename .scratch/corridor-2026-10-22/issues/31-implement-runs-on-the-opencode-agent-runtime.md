# Implement runs on the opencode agent runtime

**Status:** ready-for-agent

**Source:** ADR-0030 (cutover order: triage, review, verify, refine, then implement); `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 11"

**Blocked by:** None

**What to build:** Cut the implement role over to the opencode carrier behind `DSF_HARNESS=opencode`, and give the bridge the three tools implement needs and the bridge does not have: `edit_file`, `create_commit` and `append_audit`.

**Why.** Implement is the last role with a model loop that writes the tree, and the one the native path is worst at: the corridor recorded 18–75 step runs, one that needed 1840 s of an 1800 s budget, and two attempts refused by the T11 guard for commits that did not carry the implementation. It is also the role with the largest context, which is where the carrier's prompt cache should pay off most.

**Acceptance criteria:**

1. `DSF_HARNESS=opencode` routes the implement dispatch through `runOpencodeDispatch`; unset or `native` takes `buildImplementSubgraph` with no behaviour change.
2. The bridge serves `edit_file` and `create_commit` with the same bodies the in-process catalog uses, confined to the role's workspace, and `append_audit` through the engine's own ticket writer. A path outside the workspace is refused by the workspace seam.
3. `OPENCODE_STEP_CEILING.implement` is set from the measured native runs at ≥2× the longest legitimate observation (75 steps, so 150).
4. The carrier passes the role prompt's message to the opencode CLI so that a prompt beginning with a dash cannot be parsed as a flag, and the role prompt's YAML frontmatter is not repeated in the agent body.
5. Both carriers reach the same verdict and the same proposed transition on the same seed, and the two implementation commits are compared file by file.
6. Measured: steps, fresh input, cache reads, output and wall per carrier.
7. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** the T11 guards (the exact-commit pin), the `ci` and `merge` subgraphs, which are deterministic and have no model loop to migrate, and the delete-the-native-path step, which waits until every role has cut over.

## Outcome

The bridge now serves `edit_file` and `create_commit` through the same workspace seam the
in-process path uses, and `append_audit` through the engine's own ticket writer.
`OPENCODE_STEP_CEILING.implement` is 150, twice the longest legitimate native run (75 steps).

The first carrier run died before the model: the implement prompt is the one role prompt with no
`## Phase-1 user prompt` section, so the carrier fell back to the whole prompt text — YAML
frontmatter included — as the user turn, and opencode's parser read the leading `---` as an option
(`Unrecognized flag: ---`). The carrier now strips the role prompt's frontmatter from the agent
body and passes `--` before the message (defect 26).

Seed: the corridor target driven to `ready-to-implement`, copied, with the driver's own path change
committed in each copy so both started from a clean tree.

| | Native | Carrier |
|---|---|---|
| Verdict | T11 `ready-for-ci`, one commit | T11 `ready-for-ci`, one commit |
| Files | `src/server.ts` 40 lines, `tests/server.test.ts` 93 lines | `src/server.ts` 35 lines, `tests/server.test.ts` 127 lines |
| Steps | 66 | 52 |
| Fresh input tokens | 1,555,856 | 49,459 |
| Cache-read tokens | 0 | 2,940,330 |
| Wall | 974.9 s | 846.2 s |

**The carrier is faster on the heaviest role**: 13% less wall clock and 21% fewer steps, with the
same verdict and an equivalent implementation. The native loop re-sends the whole conversation on
every step (1.56M fresh input tokens, about 23.6k per step); the carrier's prompt cache absorbs
that (2.94M cache reads against 49k fresh input). The wall clock follows the model's work, so the
carrier's steps get cheaper as the context grows.

AC 1–7 met. Numbers in `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 12", defect 26.
