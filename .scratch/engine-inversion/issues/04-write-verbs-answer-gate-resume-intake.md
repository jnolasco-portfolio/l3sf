# 04: Remaining write verbs — answer-gate, resume, intake

**What to build:** The other three mutating verbs that complete the write surface. After this ticket, the full write API is reachable from the CLI: a developer can record a human gate decision, resume a paused workflow, and intake a brand-new ticket — all of them appending to `## Audit` under the per-ticket `flock` and applying the 13-step procedure.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] `lib/engine/verbs/answer-gate.ts` — `dsf answer-gate <NN> --decision=<decision> [--feature=<slug>]`. Reads the ticket under the per-ticket `flock`. Verifies it is at a human-gate state. Builds a `human_gate` envelope with the decision. Runs `lib/orchestrator-decide.ts:decide`. Appends the transition. Valid `--decision` values per state: `spec-awaiting-human` → `approve_refinement | request_changes | reject`; `ready-to-merge` → `approve_merge | request_changes | reject`; `awaiting-human-decision` (T12) → `approve_scope_change | roll_back`; (T20) → `ship | iterate | kill`; (T23/T29) → free-form reason text
- [ ] `lib/engine/verbs/resume.ts` — `dsf resume <NN> [--feature=<slug>]`. Reads the ticket, determines what is pending (next Sub-agent dispatch, or human-gate answer awaiting recording), and dispatches the corresponding verb internally. Idempotent: re-running `dsf resume` on a ticket in mid-dispatch continues from where the last audit event left off
- [ ] `lib/engine/verbs/intake.ts` — `dsf intake --feature=<slug> --identity=<id> [--explicit-nn=<NN>]`. Runs the existing `lib/orchestrator-intake.ts:classifyIntake` four-case decision, atomically writes the mirror via `lib/intake-runtime.ts`, appends the intake `note` audit event, dispatches the Triage Sub-agent via `runAgent({ role: 'triage', ... })`, and applies the resulting T02/T01/T03 transition
- [ ] Every write verb acquires the per-ticket `flock` before reading or writing and releases on exit (success or failure)
- [ ] Every write verb's audit append uses atomic `.tmp` + `mv`
- [ ] Every write verb's failure path appends a `rejection` event with the error reason before returning exit 1
- [ ] `dsf answer-gate` validates that `--decision` is legal for the current state; exits 1 with a clear refusal otherwise (e.g., trying to approve_refinement on a ticket that is not at `spec-awaiting-human`)
- [ ] Existing intake tests (`tests/intake-runtime.test.ts`, `tests/orchestrator-intake.test.ts`) pass unchanged when the intake flow is invoked via `dsf intake`
- [ ] Demoable: a fixture script that drives one ticket from `needs-triage` to `done` via `dsf dispatch` + `dsf answer-gate` (replay-driven mock envelopes) passes end-to-end
- [ ] `npm run typecheck` passes; all new write-verb tests pass deterministically

## Deviations from this ticket (recorded during implementation)

These were deliberately decided while implementing; each is a place where the
ticket's aspiration and the state machine disagreed, or where a practical
constraint forced an addition. The assertion-level behaviour is covered by the
verb tests under `tests/engine/verbs/`.

1. **`ready-to-merge` is not a decision gate in Phase 1.** The ticket lists
   `ready-to-merge` → `approve_merge | request_changes | reject`, but
   `lib/state-machine.ts` has no Phase 1 human-driven transition out of
   `ready-to-merge` — the only exit is T28/T29, run by the Merge Sub-agent, not
   a human. `dsf answer-gate` therefore accepts the state (it is in
   `HUMAN_GATE_STATES`) but its decision routing table has no entries for it,
   so any decision refuses with `INVALID_DECISION_FOR_STATE` and points the
   user at `dsf dispatch <NN>`. No `approve_merge` decision exists.
2. **Decision validation is per-state, not per-origin.** The ticket scopes
   `awaiting-human-decision` by origin: (T12) → `approve_scope_change |
   roll_back`; (T20) → `ship | iterate | kill`; (T23/T29) → free-form. The
   13-step procedure routes by `(proposed_state, current_state_observed)`
   (step 4) — the state machine has one route per pair, so the origin gate is
   not distinguished. `answer-gate` therefore validates the *state* (any
   awaiting-human-decision decision the union allows is accepted; step 9d then
   pins the decision for the routed transition). `request_changes` was added to
   the awaiting-human-decision vocabulary (routes to T24) and
   `free_form_decision` covers the T23/T29 free-form case.
3. **New CLI flags beyond the ticket syntax.** `--spec-version` /
   `--acceptance-criteria-version` / `--rationale` were added to
   `dsf answer-gate`. The first two are functionally required: step 9d rejects
   the spec-gate transitions (T08–T10) unless the exact spec /
   acceptance-criteria versions are recorded (refusing empty versions).
   `--rationale` defaults to `human gate decision: <decision>`.
4. **`resume` does not internally record a human-gate decision.** The ticket
   says resume "dispatches the corresponding verb internally". For human-gate
   states no decision is supplied to `dsf resume`, so it prints an actionable
   `AWAITING_HUMAN_DECISION` along with the `dsf answer-gate` command and exits
   1 (non-zero so CI/scripts see the ticket is still blocked). It *does*
   delegate the pending Sub-agent dispatch to the `dispatch` verb handler
   internally.
5. **`--explicit-nn` is honored for the only wired kind (`Local Markdown`).**
   The ticket's syntax lists `[--explicit-nn=<NN>]`; the verb pins the mirror
   filename NN from it, else the next free NN in the feature. The staging write
   is an exclusive create (`open(..., \"wx\")`) — closing the TOCTOU where two
   concurrent intakes could pick the same NN and the second would silently
   overwrite the first (a brand-new ticket has no `flock` yet, so ADR-0003
   cannot serialize the allocation).
