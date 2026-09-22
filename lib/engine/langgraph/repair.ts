// Bounded repair loop (spec US 8-9, DSF Implementation Decision 9; ticket
// 02). The per-role skeleton is `plan → tool-loop → repair? → emit`; when
// the emit node's envelope fails Zod validation, the `repair` node feeds the
// `ZodError.issues` back into the next tool-loop turn instead of failing the
// whole dispatch. After `retryBudget` repair attempts the subgraph stops
// looping (surfacing a `human_decision_required` envelope upstream).
//
// `formatZodIssues` renders issues as a compact, model-consumable message;
// `repairLoop` wraps the generate→validate pair with the bounded retry.
// Ticket 04+ wires this into each role's tool loop; it is unit-tested in
// isolation here (US 39).
import { ZodError, type ZodIssue } from "zod";

export interface RepairLoopOptions<T> {
  // Produces the next candidate. Receives the formatted `ZodError.issues`
  // from the previous failed attempt (null on the first attempt) so the
  // model can repair its emission.
  generate: (feedback: string | null) => Promise<unknown> | unknown;
  // Parses/validates the candidate into `T`. Throws a `ZodError` (or any
  // zod-flavoured issue-bearing error) when the candidate is invalid.
  validate: (candidate: unknown) => T;
  // Number of repair retries after the first attempt. Default 2 (spec US 9).
  retryBudget?: number;
}

// Renders Zod issues as one bullet per issue with the dotted path, so the
// feedback message tells the model exactly which field was wrong and why.
export function formatZodIssues(issues: readonly ZodIssue[]): string {
  if (issues.length === 0) return "the emitted value failed validation";
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `- ${path}: ${issue.message}`;
    })
    .join("\n");
}

// Runs `generate`/`validate` up to `retryBudget + 1` times. On a `ZodError`
// the issues are formatted and passed to the next `generate` call; on
// exhaustion throws `RepairExhaustedError` carrying the last issues. Any
// non-zod error propagates immediately — a crash is not a repair target.
export async function repairLoop<T>(
  options: RepairLoopOptions<T>,
): Promise<{ value: T; attempts: number }> {
  const budget = options.retryBudget ?? 2;
  const maxAttempts = budget + 1;
  let lastIssues: ZodIssue[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const feedback = attempt === 1 ? null : formatZodIssues(lastIssues);
    const candidate = await options.generate(feedback);
    try {
      return { value: options.validate(candidate), attempts: attempt };
    } catch (err) {
      if (!isZodError(err)) throw err;
      lastIssues = err.issues;
    }
  }

  throw new RepairExhaustedError(lastIssues, maxAttempts);
}

// Thrown when the repair budget is spent. Subgraphs catch this and emit a
// `human_decision_required` envelope instead of looping forever (US 9).
export class RepairExhaustedError extends Error {
  readonly issues: readonly ZodIssue[];
  readonly attempts: number;
  constructor(issues: readonly ZodIssue[], attempts: number) {
    super(
      `repair budget exhausted after ${attempts} attempts; last validation issues:\n` +
        formatZodIssues(issues),
    );
    this.name = "RepairExhaustedError";
    this.issues = issues;
    this.attempts = attempts;
  }
}

function isZodError(err: unknown): err is ZodError {
  return err instanceof ZodError;
}