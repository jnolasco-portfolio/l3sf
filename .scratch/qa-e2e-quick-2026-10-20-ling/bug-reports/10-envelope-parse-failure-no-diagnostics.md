# Bug report 10 — ENVELOPE_PARSE_FAILED surfaced no model output, making the failure undebuggable

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (ticket 03), 2026-10-20
**Severity:** medium (undiagnosable refusal; the corridor stalled with the implementation already committed)
**Status:** FIXED+MERGED — fix `a627862`, merge `b1ff087` (`envelope-parse-failure-diagnostics/01`, gates 1709/1709, two-axis review + verification pass)

## What happened

Two consecutive implement dispatches refused with `ENVELOPE_PARSE_FAILED — envelope parse failed after 1 corrective round: No object generated: response did not match schema.` The first had already committed the implementation (`a2d0545`), so the work landed and the T11 binding did not. `L3SF_TRACE_TOOL_LOOP=1` showed only tool-phase steps; the parse phase's raw output was not traced, so there was no way to see the offending envelope.

## Fix

The refusal message now carries a bounded excerpt of the raw model output plus the schema issue paths; the full raw text goes to stderr under the trace flag (the verbs write one JSON refusal line to stderr and the drive verb parses the first line, so extra stderr must stay behind the flag). The budget paths carry the same diagnostics.

Review fold-ins: the AI SDK wraps the zod error one level down (`TypeValidationError.cause`) — the extraction walks the cause chain; the issue summary ranks nested paths first (the flat frame fields buried `implement_analysis` under the cap); the budget-path diagnostics are pinned by tests; the trace-before-refusal ordering is documented.
