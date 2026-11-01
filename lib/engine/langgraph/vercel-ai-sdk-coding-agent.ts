// VercelAiSdkCodingAgent (spec Implementation Decision 18; ticket 01 declared
// the seam, the remediation supplies the only concrete implementation). A
// thin, typed wrapper over the dispatch path: `run` renders nothing
// itself — the dispatch primitive owns prompt rendering — it hands the
// rendered prompt (role prompt + envelope instruction + context block) to
// `runAgent`, which routes the role to its host and returns the canonical
// Dispatch Envelope.
//
// Since ADR-0030 the model-loop roles are hosted by the opencode carrier, so
// the route through `runAgent` ends at the carrier rather than at a role
// subgraph; the deterministic roles (`ci`, `merge`) still run as subgraphs.
//
// Lives in the langgraph layer because it adapts dispatch; the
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