// `DispatchError` in one place. Extracted from `lib/engine/dispatch.ts` so
// engine-internal failure raisers that sit BELOW the dispatch primitive —
// the typed tool loop (`lib/engine/langgraph/typed-tool-loop.ts`), which the
// primitive's own subgraphs import — can throw the same typed error without
// a circular import (dispatch.ts → subgraphs → typed-tool-loop → dispatch.ts).
//
// `dispatch.ts` re-exports both names unchanged (`runAgent, DispatchError`
// call sites in verbs and tests keep resolving), so this move is invisible
// to existing consumers.
export type DispatchErrorCode =
  | "SPAWN_FAILED"
  | "ENVELOPE_EXTRACTION_FAILED"
  // qa-e2e-quick-2026-10-19 ticket 01: the two terminal tool-loop paths had
  // no codes — step-ceiling exhaustion threw a plain `Error` (name-shaped
  // "ToolLoopBudgetExhaustedError") and double parse failure propagated raw
  // AI-SDK text, both surfacing as the generic `DISPATCH_FAILED` verb
  // refusal. With typed codes the operator triages the failure family from
  // the refusal/audit line alone.
  | "TOOL_LOOP_BUDGET_EXHAUSTED"
  | "ENVELOPE_PARSE_FAILED";

export class DispatchError extends Error {
  readonly code: DispatchErrorCode;
  readonly role: string;
  // Optional cause chain: a spawn error, an `AiError`/`NoOutputGeneratedError`,
  // or a Zod issue list. Tests and verb handlers read `cause.code`/`cause.issues`
  // to render a specific refusal. Tool-loop raisers attach plain telemetry
  // objects (`{ trigger, steps, commit_calls }` for budget paths,
  // `{ corrective_rounds }` for the parse path).
  override readonly cause?: unknown;
  constructor(
    code: DispatchErrorCode,
    role: string,
    reason: string,
    cause?: unknown,
  ) {
    super(`dispatch(${role}): ${code} — ${reason}`);
    this.name = "DispatchError";
    this.code = code;
    this.role = role;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}
