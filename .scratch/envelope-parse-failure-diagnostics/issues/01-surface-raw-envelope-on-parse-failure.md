# ENVELOPE_PARSE_FAILED must surface the raw model output and the schema mismatch

**Status:** done

**What to build:** in `lib/engine/langgraph/typed-tool-loop.ts`, when the parse phase fails schema validation, surface what the model actually produced: the raw text (truncated) and the schema issue paths. Today the refusal collapses to "No object generated: response did not match schema." — the operator has no way to see the offending envelope, so a dispatch that lands the work but emits a malformed envelope is undebuggable and strands the ticket at `ready-to-implement` with the commit already in HEAD.

**Live evidence (sweep qa-e2e-quick-2026-10-19-rerun, ticket 03, 2026-10-20):** two consecutive implement dispatches ended `ENVELOPE_PARSE_FAILED — envelope parse failed after 1 corrective round: No object generated: response did not match schema.` The first had already committed the implementation (`a2d0545 feat(todo-app): implement FR-1 CLI (add/list/done/rm/clear) backed by .todo.json`, `commit_calls=1`), so the work landed and the T11 binding did not. `L3SF_TRACE_TOOL_LOOP=1` shows only tool-phase steps; the parse phase's raw output is not traced.

**Ground truth:** the AI SDK's `NoObjectGeneratedError` carries `text` (the raw generated text), `cause`, and `finishReason`. In AI SDK v7 the `cause` is a `TypeValidationError` whose own `cause` is the zod error, so the issue list sits one level down the cause chain — the extraction must walk the chain rather than assume the taxonomy. The engine's catch block currently uses only the error type and the message.

**Acceptance criteria:**
1. The refusal message carries a bounded excerpt of the raw model output (e.g. 200 chars, whitespace-collapsed) and the schema issue paths (e.g. `implement_analysis.commit_sha: expected string, received null`), so the operator-facing refusal names the offending envelope instead of only "response did not match schema". The excerpt flows through the verbs' JSON refusal line and into the audit trail.
2. The full raw model text (bounded, e.g. first 2000 chars) plus the schema issues are written to stderr **when tracing is enabled** (`L3SF_TRACE_TOOL_LOOP=1`). The verbs write one JSON refusal line to stderr and the drive verb parses the first stderr line, so unbounded extra stderr output must not preempt that line — the trace flag is the existing gate for verbose loop output.
3. The raw text is bounded in every path — no unbounded model output in logs or messages.
4. Regression test in `tests/engine/langgraph/typed-tool-loop.test.ts`: a stub model whose parse-phase output is invalid JSON asserts that the raised error's message includes the raw-output excerpt. The existing "malformed emission is rejected" pin and the drive verb's stderr-contract pin must stay green.
5. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (`lib/engine/langgraph/`) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). Diagnosability only: do not change the schema, the corrective-round count, or the refusal codes.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `a627862` (fix(engine): surface raw envelope output on schema rejection (envelope-parse-failure-diagnostics/01)). The acceptance criteria were verified against the current tree.
