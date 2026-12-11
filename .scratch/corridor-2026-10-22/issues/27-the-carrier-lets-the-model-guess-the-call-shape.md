# The carrier lets the model guess the call shape, and it guesses wrong twice

**Status:** done

**Source:** `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 7b"; ADR-0030 §1a

**Blocked by:** None

**What to build:** Make the carrier's guidance block state the exact code-mode call, so the model does not spend steps discovering it. The measured cost of triage on the carrier (8–18 steps against the native 6) is dominated by wrong call shapes, not by work.

**Why.** Two failures are visible in the trace of `corridor-2026-10-22/26`, both caused by the guidance L3SF writes:

1. The block lists the tools by their wire names (`l3sf_read_file`) and then says "run `tools["l3sf"].<tool>({...})`". The model read `<tool>` as the wire name and called `tools.l3sf.l3sf_read_file`, which does not exist. One step lost.
2. Nothing says the envelope's fields go at the top level. The model wrote
   `await tools.l3sf.submit_envelope({ envelope })`, so opencode's schema validation rejected it three times (twice with `{ envelope }`, once after a `search()` of the tool schema) before the model passed the fields flat. Three steps lost out of eleven.

Both are ambiguous instructions in the block L3SF controls, not model defects. The bridge never sees either call: opencode validates the tool arguments first.

**Acceptance criteria:**

1. `carrierToolGuidance` names the code-mode path per tool (`tools.l3sf.read_file`, `tools.l3sf.submit_envelope`) and says the server key is `l3sf` while the tool name drops the prefix. The prefixed wire name appears only as a label for what the tool list shows.
2. The block carries a literal `submit_envelope` example whose arguments are envelope fields at the top level, and says in words not to wrap them in `{ envelope: ... }`.
3. Tests assert: every role tool's code-mode path appears in the block; the block contains `tools.l3sf.submit_envelope({` and the words "top level"; the block does not contain a call through the prefixed name.
4. Corridor: three carrier runs on fresh rebuilds of the same ticket. Report steps, fresh input, cache reads, output and wall per run, and the median against the native 6 steps / 27,380 prompt tokens / 28.1 s.
5. Exit rule, decided before the run: three runs at ≤12 steps and ≤60 s → the cutover continues in the planned order. Still 15–20 steps → the cost is code mode itself, and the migration covers only the roles where the hand-made loop is least stable (implement, review), leaving triage, refine, ci and merge native. The outcome is recorded in ADR-0030 either way.
6. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** changing the MCP tool descriptions (the native path reads them too), and any change to the bridge's validation.

## Outcome

Two causes were found, not the one the ticket named, and one more after that:

1. The guidance listed wire names and then wrote the call as `tools["l3sf"].<tool>({...})`; the model
   doubled the prefix. The block now maps every tool (`l3sf_read_file` → `tools.l3sf.read_file({ ... })`).
2. Nothing said the envelope's fields go at the top level; the model nested them. The block now
   carries a literal `submit_envelope` example and says the wrapped shape is rejected.
3. Not in the original diagnosis: the envelope's required fields and enum values were absent, so the
   model discovered them one rejection at a time. The block now renders them from
   `RoleEnvelopeSchema[role]` through `z.toJSONSchema`, so it cannot drift from the validator.

Measured, three carrier runs per guidance version, same ticket and route:

| Guidance | Steps | Wall | Schema rejections |
|---|---|---|---|
| before | 8 / 18 / 11 | 61.7 / 235.6 / 120.2 s | 3–4 per run |
| call shape only | 17 / 9 / 22 | 122.9 / 65.9 / 262.1 s | 4 per run |
| call shape + schema fields and enums | 5 / 5 / 7 | 39.8 / 39.8 / 51.5 s | 0 |

Exit rule met (≤12 steps, ≤60 s on all three): the cutover continues in the planned order. Residual
cost is per-step, not per-waste: median prompt 47,804 against native 27,380, median wall 39.8 s
against 28.1 s. Numbers in `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 8".

Tests: `tests/engine/opencode-carrier.test.ts` pins the per-tool code-mode paths, the top-level
envelope example, the required-field lines, and the enum line that removed the last rejection.
