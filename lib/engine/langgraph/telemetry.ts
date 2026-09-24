// Telemetry layer for DSF agent lifecycle (Q5). Captures per-step metrics
// from ToolLoopAgent lifecycle callbacks. No external hosting dependency.
// Matches AI SDK v7 `onStepEnd({ stepNumber, usage, finishReason })` pattern.

import { z } from "zod";

export interface AgentTelemetryRecord {
  role: string;
  stepNumber: number;
  usage?: { totalTokens: number; promptTokens: number; completionTokens: number };
  finishReason?: string;
  timestamp?: string;
}

export interface AgentTelemetrySink {
  recordStep(record: AgentTelemetryRecord): void;
  flush(): AgentTelemetryRecord[];
}

// In-memory sink for "run anywhere" mode (no hosting, no external service).
export class MemoryTelemetrySink implements AgentTelemetrySink {
  private records: AgentTelemetryRecord[] = [];

  recordStep(record: AgentTelemetryRecord): void {
    this.records.push({ ...record, timestamp: new Date().toISOString() });
  }

  flush(): AgentTelemetryRecord[] {
    const flushed = [...this.records];
    this.records = [];
    return flushed;
  }
}

export const StepTelemetrySchema = z.object({
  role: z.string().min(1),
  stepNumber: z.number().int(),
  usage: z
    .object({
      totalTokens: z.number(),
      promptTokens: z.number(),
      completionTokens: z.number(),
    })
    .optional(),
  finishReason: z.string().optional(),
  timestamp: z.string(),
});
