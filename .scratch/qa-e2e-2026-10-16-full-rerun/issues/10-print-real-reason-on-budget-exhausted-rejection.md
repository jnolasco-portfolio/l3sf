# 10: Terminal rejections print the stale corrective event reason, asking the operator to wait for an automatic re-dispatch that already happened

**What to build:** `lib/engine/verbs/dispatch.ts` re-dispatches once with a corrective prompt when `decide` returns `retry_with_corrective` (bugs' F2 mechanism near line 1042). When the budget is exhausted it converts the decision to a terminal `rejection` with the correct reason `corrective budget exhausted; …` (line ~1090) — but the CLI refusal then prints `decision.auditEvent.reason` (line ~1138), which is the *original* corrective audit event whose reason text is `agent_result.proposed_state is null or empty: re-dispatching with corrective prompt`. The operator reads a refusal whose message announces an automatic action, past tense. Print `decision.reason` for rejections instead of the stale audit-event reason. See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/10-empty-envelope-refusal-promises-redispatch.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] A terminal rejection that came from a corrective budget exhaustion refuses with a message containing `corrective budget exhausted`, not `re-dispatching with corrective prompt`.
- [x] Plain rejections (no corrective round) still print the original decision reason unchanged.
- [x] The audit event written to the ticket for the budget-exhausted case keeps the `corrective budget exhausted` reason.
- [x] A regression test in `tests/` drives a two-round empty-`proposed_state` dispatch and asserts the refusal message.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
