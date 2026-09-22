// PolicyGate seam (spec ID #17, #20; ticket 01). A `PolicyGate` wraps every
// tool's `execute` with allowlisted commands, paths, sizes, and durations —
// no agent path may execute an unrestricted shell. The gate answers
// `allow(op)` with one of three verdicts:
//   - allow                  — proceed
//   - deny(reason)           — refuse; the tool-loop surfaces the reason to
//                              the agent so it can recover (not retry forever)
//   - ask(human)             — require an explicit per-ticket policy override
//                              (spec § Implementation Decision 7; surfaced as
//                              `human_decision_required` by the subgraph)
//
// Ticket 01 declares the seam; the default gate implementation configured
// from `dsf.config.json` `policy` section and the per-tool `guard()` wrapper
// land in ticket 12.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI SDK.
import { z } from "zod";

// The Zod schema for a policy gate's *config*: the allowlists the default
// gate enforcement reads from `dsf.config.json` `policy` (ticket 12). Declared
// here so the per-call options validate up front.
export const PolicyGateConfigSchema = z
  .object({
    // Allowlisted command prefixes for `run` (e.g. ["npm test", "npm run",
    // "node", "tsx"]). A command not matching any allowlist entry is denied.
    allowCommands: z.array(z.string().min(1)).optional(),
    // Allowlisted path prefixes for read/write tools.
    allowPaths: z.array(z.string().min(1)).optional(),
    // Max output bytes for read/search tools; oversized outputs are truncated.
    maxOutputBytes: z.number().int().min(0).optional(),
    // Max wall-clock ms for a single `run` call.
    maxRunDurationMs: z.number().int().min(0).optional(),
  })
  .strict();

export type PolicyGateConfig = z.infer<typeof PolicyGateConfigSchema>;

// A typed, request-shaped denial that the tool-loop converts into a
// user-visible tool error message (so the agent recovers instead of retrying
// the same call forever).
export class PolicyDeniedError extends Error {
  readonly kind: "deny" | "ask";
  readonly op: ToolOp;
  constructor(op: ToolOp, kind: "deny" | "ask", reason: string) {
    super(reason);
    this.name = "PolicyDeniedError";
    this.op = op;
    this.kind = kind;
  }
}

// The operation a tool is about to perform — the gate's input.
export interface ToolOp {
  // Tool name: "run" | "apply_patch" | "read_file" | "search_content" | ...
  readonly tool: string;
  // Command + first arg prefix for `run` ops (e.g. "npm test", "git add").
  readonly command?: string;
  // Path prefix for file tools (resolved workspace-relative or absolute).
  readonly path?: string;
  // Output / file size in bytes when known.
  readonly sizeBytes?: number;
  // Expected duration ceiling in ms when known.
  readonly durationMs?: number;
}

export type PolicyVerdict =
  | { readonly allow: true }
  | { readonly allow: false; readonly kind: "deny"; readonly reason: string }
  | { readonly allow: false; readonly kind: "ask"; readonly reason: string };

export interface PolicyGate {
  readonly name: string;
  /** `true` allows; a `PolicyVerdict` allows/denies/asks with a reason. */
  allow(op: ToolOp): boolean | PolicyVerdict;
}

// A gate that allows everything — the pre-ticket-12 default and the seam
// contract for tools ahead of the real allowlists. `LocalWorkspace` consults
// this so the policy hook is present from ticket 01 even though the
// enforcement configuration lands in ticket 12.
export const allowAllGate: PolicyGate = {
  name: "allow-all",
  allow: () => true,
};

// Convenience: normalizes a gate's verdict into a boolean + refusal reason.
export function evaluateVerdict(
  gate: PolicyGate,
  op: ToolOp,
): { allowed: true } | { allowed: false; kind: "deny" | "ask"; reason: string } {
  const verdict = gate.allow(op);
  if (verdict === true || (typeof verdict === "object" && verdict.allow === true)) {
    return { allowed: true };
  }
  const denied = verdict as Extract<PolicyVerdict, { allow: false }>;
  return {
    allowed: false,
    kind: denied.kind,
    reason: denied.reason ?? `policy gate '${gate.name}' denied ${op.tool}`,
  };
}