// CodingAgent seam (spec ID #4, #18; ticket 01). A `CodingAgent` is the
// per-backend LLM carrier: a typed `run(input) → output` wrapper around a
// role's dispatch. This seam is the placeholder the Engine depends on today;
// the only concrete implementation is `VercelAiSdkCodingAgent` (spec
// Implementation Decision 18), which defers to the dispatch primitive —
// OpenCode is NOT a CodingAgent (ADR-0011); since ADR-0030 it is the carrier
// the dispatch primitive hands model-loop roles to.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI SDK.
import { z } from "zod";

// The Zod schema for a coding agent's *config* (per-call options the Engine
// can validate). Absent a per-role `model` field in `l3sf.config.json`, the
// provider falls back to `L3SF_MODEL` / its own default.
export const CodingAgentConfigSchema = z
  .object({
    model: z.string().min(1).optional(),
    // Per-role retry budget (spec ID #9); default 2 when unset.
    retryBudget: z.number().int().min(0).max(10).optional(),
    // Bounded tool-loop turns per invocation; guards against unbounded tool
    // loops when the model cannot converge (spec § Implementation Decisions
    // 4-5). Default 20.
    maxToolLoopTurns: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export type CodingAgentConfig = z.infer<typeof CodingAgentConfigSchema>;

export interface CodingAgentRunInput {
  // The Sub-agent role this agent is running as (triage, refine, ...).
  // Picks the role's prompt file and tool binding.
  readonly role: string;
  // The rendered worker prompt (role prompt + envelope instruction + context
  // block). The dispatch primitive owns prompt rendering — the agent only
  // turns the prompt into an envelope.
  readonly prompt: string;
  // The typed workspace the agent's tools operate on. Bound by the dispatch
  // primitive per call (LocalWorkspace today; WorktreeWorkspace later).
  readonly workspace: unknown;
  readonly config?: CodingAgentConfig;
}

// A coding agent's output is intentionally opaque at the seam: the concrete
// implementations emit the typed `DispatchEnvelope` (spec ADR-0008), and the
// per-role envelope types refine this to the role-specific analysis payload.
export interface CodingAgentOutput {
  readonly [key: string]: unknown;
}

export interface CodingAgent {
  readonly name: string;
  run(input: CodingAgentRunInput): Promise<CodingAgentOutput>;
}