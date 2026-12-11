// The research artifact's envelope shape, and how to unwrap it.
//
// Research is invoked from refine through `skill_run('l3sf-research', …)` and
// produces a `ResearchArtifact` — four arrays, no envelope frame. The
// dispatch primitive returns it wrapped in a synthetic envelope so the runner
// stays uniform, and the caller unwraps it again.
//
// Two callers unwrap it: the native path (`lib/engine/dispatch.ts` builds the
// synthetic envelope, `lib/engine/langgraph/skill-executors.ts` unwraps it)
// and the MCP bridge, where refine runs on the opencode carrier and the
// research phase is a nested carrier dispatch. One definition, both paths.
import { randomUUID } from "node:crypto";

import type { Envelope } from "./envelope.ts";

/**
 * The synthetic envelope that carries a research artifact. The shape matches
 * the native research subgraph's: `kind: "refine"` with the artifact as the
 * first output artifact's JSON content.
 */
export function researchArtifactEnvelope(artifact: unknown): Envelope {
  return {
    kind: "refine" as const,
    operation_id: null,
    ticket_id: null,
    agent: "l3sf-research",
    status: "succeeded" as const,
    proposed_state: null,
    current_state_observed: null,
    reason: "research artifact produced",
    refine_analysis: null,
    output_artifacts: [
      {
        artifact_id: `research-${randomUUID()}`,
        type: "specification",
        content: JSON.stringify(artifact),
      },
    ],
    evidence_refs: [],
    audit_events: [],
    created_at: new Date().toISOString(),
  } as unknown as Envelope;
}

/**
 * The artifact inside a research envelope. `undefined` when the envelope
 * carries no usable artifact, so the caller can fall back to the warning
 * shape rather than handing refine a broken artifact.
 */
export function researchArtifactOf(
  envelope: Record<string, unknown>,
): unknown | undefined {
  const artifacts = envelope["output_artifacts"];
  if (!Array.isArray(artifacts) || artifacts.length === 0) return undefined;
  const first = artifacts[0] as { content?: unknown } | undefined;
  if (first === undefined || typeof first.content !== "string") return undefined;
  try {
    return JSON.parse(first.content) as unknown;
  } catch {
    return undefined;
  }
}
