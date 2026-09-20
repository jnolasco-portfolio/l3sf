# 12: Integrate jsonrepair for robust envelope extraction

The Triage worker occasionally emits structurally wrong shapes — e.g.
`dependencies` as an object instead of an array — which the existing
repair steps (fence-strip, brace-isolate, trailing-comma drop, missing-bracket
insertion, missing-brace wrap) cannot fix. `jsonrepair` is already in
`package.json` but not wired into the extraction pipeline.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B,
intake 06: `triage_analysis.classification.dependencies: Expected array,
received object`). Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/12-jsonrepair-integration.md`.

**What to build:**

1. In `lib/engine/envelope.ts`, import `jsonrepair` and add a final repair
   attempt in `tryRepairJson`: after all existing attempts fail, run
   `repair(raw)` and return the result if it parses.
2. Add regression tests in `tests/engine/envelope.test.ts`:
   - envelope with `dependencies` as object gets repaired to array,
   - envelope with `risks` as object gets repaired to array,
   - valid envelopes still pass.
3. Confirm the E2E ticket 06 repro repair succeeds.

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] `jsonrepair` integrated into `tryRepairJson`.
- [ ] Regression tests added.
- [ ] Valid envelopes pass unchanged.
- [ ] Bug report referenced from PR description.
