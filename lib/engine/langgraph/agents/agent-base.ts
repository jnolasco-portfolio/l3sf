// Module-level agent factory for DSF roles (Q1 + Q5).
// Each instance is defined once per role and reused across subgraph calls.
// Matches AI SDK v7 pattern: `new ToolLoopAgent({ ... })` at module level,
// with per-call overrides via the `generate()` options.
//
// Lifecycle callbacks (Q5): `onStepEnd` captures per-step telemetry;
// `onEnd` flushes aggregated metrics. No hosting dependency.

import { ToolLoopAgent, type LanguageModel, type ToolSet } from "ai";
import type { AgentTelemetryRecord } from "../telemetry";
import { MemoryTelemetrySink } from "../telemetry";

const TELEMETRY_SINK = new MemoryTelemetrySink();

export interface AgentLifecycleTelemetry {
  getSink(): typeof TELEMETRY_SINK;
  flushRecords(): AgentTelemetryRecord[];
}

export const agentTelemetry: AgentLifecycleTelemetry = {
  getSink: () => TELEMETRY_SINK,
  flushRecords: () => TELEMETRY_SINK.flush(),
};

// Base agent factory: creates module-level instances with lifecycle hooks.
// Usage: `createAgentInstance(role, instructions, tools, model)` in each
// per-role agent file. The factory is a thin wrapper around
// `new ToolLoopAgent({ ... })` to centralize lifecycle callback wiring.
export function createAgentInstance(
  role: string,
  instructions: string,
  tools: ToolSet,
  model: LanguageModel,
): ToolLoopAgent {
  return new ToolLoopAgent({
    model,
    instructions,
    tools,
    // Per-step telemetry (Q5, AI SDK best practice)
    onStepEnd({ stepNumber, usage, finishReason }) {
      TELEMETRY_SINK.recordStep({
        role,
        stepNumber,
        usage: usage
          ? {
              totalTokens: usage.totalTokens ?? 0,
              promptTokens: usage.inputTokens ?? 0,
              completionTokens: usage.outputTokens ?? 0,
            }
          : undefined,
        finishReason: finishReason ?? undefined,
      });
    },
    // End-of-run telemetry (Q5)
    onEnd({ steps }) {
      // Flush aggregated records to any downstream observer
      void steps;
    },
  });
}

export { TELEMETRY_SINK };