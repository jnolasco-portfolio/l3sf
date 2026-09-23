// VercelAiSdkCodingAgent (spec Implementation Decision 18; ticket 01 declared
// the seam, the remediation supplies the only concrete implementation). A
// thin, typed wrapper over the LangGraph subgraph path: `run` renders nothing
// itself — the dispatch primitive owns prompt rendering — it hands the
// rendered prompt (role prompt + envelope instruction + context block) to
// `runAgent`, which routes to the role subgraph, drives the Vercel AI SDK
// model call through the replay/provider seams, and returns the canonical
// Dispatch Envelope.
//
// Lives in the langgraph layer because it adapts SDK-facing dispatch; the
// seam (`lib/engine/seams/coding-agent.ts`) stays framework-free. OpenCode
// is NOT a CodingAgent (ADR-0011): this class is the only implementation.
import type {
  CodingAgent,
  CodingAgentRunInput,
  CodingAgentOutput,
} from "../seams/coding-agent.ts";
import { runAgent } from "../dispatch.ts";

function workspacePathOf(workspace: unknown): string | undefined {
  if (workspace !== null && typeof workspace === "object" && "path" in workspace) {
    const path = (workspace as { path: unknown }).path;
    if (typeof path === "string") return path;
  }
  return undefined;
}

export class VercelAiSdkCodingAgent implements CodingAgent {
  readonly name = "vercel-ai-sdk";

  async run(input: CodingAgentRunInput): Promise<CodingAgentOutput> {
    // The agent defers to the dispatch primitive for model resolution (input
    // model / replay cassette / getModel) and checkpointer plus tool-deps
    // construction — the same path verb handlers take. `config.retryBudget`
    // is carried when the Role subgraph options support it (the dispatch's
    // RunAgentInput currently does not thread it through; subgraph defaults
    // apply).
    const envelope = await runAgent({
      role: input.role,
      prompt: input.prompt,
      cwd: workspacePathOf(input.workspace),
    });
    return envelope as CodingAgentOutput;
  }
}