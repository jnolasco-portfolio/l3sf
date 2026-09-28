# 12: `dsf run --prompt` verb

`dsf run --prompt=<string|->` is the Machinist-style one-shot: intake the prompt as a new ticket, then drive the workflow through the resume loop until the first human gate. It uses the existing intake pipeline (so a raw prompt enters the canonical `needs-triage` state through the same path `dsf intake` produces) and the existing resume-driven dispatch loop. The verb exits when the workflow reaches a gate; humans then use `dsf pending` and `dsf answer-gate`.

**What to build:** Running `dsf run --prompt="..." --repo=<bare-target>` against a target that has just been scaffolded intakes the prompt, dispatches triage, refines, and lands at `spec-awaiting-human` (the first gate); the verb exits 0 with a line-delimited JSON summary of "ticket <NN> reached gate <state>". The ticket's `Status:` line is `ready-to-spec` (if triage succeeded) or a refusal code from intake.

**Blocked by:** 06 (uses dispatch's env-pass-through surface), 08 (uses `--repo` plumbing), 10 (scaffold provides `docs/agents/issue-tracker.md`)

**Status:** ready-for-agent

- [ ] `dsf run --prompt=<string> --repo=<path>` against a scaffolded target intakes the prompt and runs triage + refine.
- [ ] The resulting ticket's `Status:` line lands at `spec-awaiting-human` (first gate) or a typed intake refusal.
- [ ] The verb exits 0 on a clean gate-stop; non-zero on intake refusal.
- [ ] `dsf run --prompt=-` reads the prompt from stdin (so `echo "..." | dsf run --prompt=-` works).
- [ ] The resume-from-gate flow resumes by running `dsf resume <NN>` against the same target, no shape change to the gate answers.
- [ ] Tests cover the intake-driven pathway and the resume-driven pathway; the smoke test (T16) drives the full needs-triage → done path.

## Audit
