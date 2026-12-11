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
// from `l3sf.config.json` `policy` section and the per-tool `guard()` wrapper
// land in ticket 12.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI SDK.
import { z } from "zod";

// The Zod schema for a policy gate's *config*: the allowlists the default
// gate enforcement reads from `l3sf.config.json` `policy` (ticket 12). Declared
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
    // Opt-in flag for the web_search tool (ADR-0017). Default false.
    webSearch: z.boolean().optional(),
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

// The default config-driven gate (ticket 12). Built from the `policy` section
// of `l3sf.config.json` (`PolicyGateConfig`): allowlisted `run` command
// prefixes, allowlisted path prefixes, a max output size, and a max run
// duration. Each dimension is enforced only when configured — a config that
// omits `allowCommands` leaves shell commands unrestricted (still routed
// through `spawn.run`, never a shell). With no config at all the gate is
// `allowAllGate`, preserving the pre-ticket-12 behaviour for repos without a
// `policy` section.
export function defaultPolicyGate(config: PolicyGateConfig | undefined | null): PolicyGate {
  if (config === undefined || config === null) {
    return allowAllGate;
  }
  const allowCommands = config.allowCommands ?? [];
  const allowPaths = config.allowPaths ?? [];
  const maxOutputBytes = config.maxOutputBytes;
  const maxRunDurationMs = config.maxRunDurationMs;

  return {
    name: "default-policy",
    allow: (op) => {
      // webSearch opt-in (ADR-0017). The schema's `webSearch` field is
      // opt-in: when the config omits it, web_search calls are denied
      // before the seam client is reached. This is the only place the
      // flag is enforced — the engine's `defaultPolicyGate` is the seam
      // the off-Engine MCP bridge mirrors (ticket 03, AC-4).
      if (op.tool === "web_search" && config.webSearch !== true) {
        return {
          allow: false,
          kind: "deny",
          reason:
            `web_search is disabled by the policy gate ` +
            `(set l3sf.config.json policy.webSearch: true or ` +
            `L3SF_POLICY='{"webSearch":true}')`,
        };
      }
      if (allowCommands.length > 0 && op.command !== undefined) {
        if (!allowCommands.some((entry) => commandMatchesPrefix(op.command!, entry))) {
          return {
            allow: false,
            kind: "deny",
            reason:
              `command '${op.command}' is not allowlisted ` +
              `(allowed: ${allowCommands.join(", ")})`,
          };
        }
      }
      if (allowPaths.length > 0 && op.path !== undefined) {
        if (!allowPaths.some((entry) => op.path!.startsWith(entry))) {
          return {
            allow: false,
            kind: "deny",
            reason:
              `path '${op.path}' is not allowlisted ` +
              `(allowed prefixes: ${allowPaths.join(", ")})`,
          };
        }
      }
      if (maxOutputBytes !== undefined && op.sizeBytes !== undefined && op.sizeBytes > maxOutputBytes) {
        return {
          allow: false,
          kind: "deny",
          reason: `output size ${op.sizeBytes} bytes exceeds configured max ${maxOutputBytes} bytes`,
        };
      }
      if (maxRunDurationMs !== undefined && op.durationMs !== undefined && op.durationMs > maxRunDurationMs) {
        return {
          allow: false,
          kind: "deny",
          reason: `duration ${op.durationMs}ms exceeds configured max ${maxRunDurationMs}ms`,
        };
      }
      return true;
    },
  };
}

// An allowlist entry matches a command signature when the signature equals the
// entry or starts with the entry followed by a space — so the entry "npm test"
// allows "npm test" and "npm test -- --reporter=dot", but not "npm testing".
function commandMatchesPrefix(signature: string, allowlistEntry: string): boolean {
  return signature === allowlistEntry || signature.startsWith(`${allowlistEntry} `);
}

// Wraps a tool's `execute` with a policy gate (ticket 12). The gate is
// consulted first with a `ToolOp` derived from the tool name and the input
// record (`path` / `command` fields when present). A deny/ask verdict throws a
// typed `PolicyDeniedError` before the underlying execute runs; the subgraph's
// tool-loop (Vercel AI SDK `tool()` error propagation) surfaces the message to
// the model so the agent can recover instead of retrying the same call forever.
// An allow verdict falls through to the underlying execute unchanged.
export function guard(
  gate: PolicyGate,
  definition: { readonly name: string; execute: (input: unknown) => unknown },
): (input: unknown) => Promise<unknown> | unknown {
  return (input: unknown) => {
    const record =
      typeof input === "object" && input !== null
        ? (input as Record<string, unknown>)
        : {};
    // The command signature is the binary and its arguments, so a policy
    // allowlist entry like "npm test" still means `npm test` and not every
    // `npm` invocation. The shape matches the workspace's own gate
    // consultation, which builds the signature the same way.
    let signature: string | undefined;
    if (typeof record["command"] === "string") {
      const argv = Array.isArray(record["args"])
        ? record["args"].filter((a): a is string => typeof a === "string")
        : [];
      signature = [record["command"], ...argv].slice(0, 3).join(" ");
    }
    const op: ToolOp = {
      tool: definition.name,
      ...(typeof record["path"] === "string" ? { path: record["path"] } : {}),
      ...(signature !== undefined ? { command: signature } : {}),
    };
    const verdict = evaluateVerdict(gate, op);
    if (!verdict.allowed) {
      throw new PolicyDeniedError(op, verdict.kind, verdict.reason);
    }
    return definition.execute(input);
  };
}
