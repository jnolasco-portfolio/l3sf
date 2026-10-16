// Runtime skill executors (remediation of the ticket-03 `stubExecute` bodies).
//
// A skill run is an adapter over the corresponding role subgraph (decision 3
// of the review remediation: `skill.execute(input, ctx)` = the role's
// subgraph driven through the dispatch primitive). `ensureRuntimeSkillExecutorsWired`
// swaps the six registered stub executes for these adapters once per process;
// the swap mutates the registry's `Skill` objects in place (the registry is
// the single table `skill_run` reads from), and `wiredToolCatalog`'s
// `skill_run` body resolves `loadSkill(name).execute` after the swap, so a
// tool-loop calling `skill_run { name: "triage", ... }` executes the triage
// subgraph over the skill's typed input.
//
// The skill input (`{ ticket_id, request, ... }`) is rendered into the prompt
// contract the role subgraphs consume (`ticket_path:` / `current_state:`
// lines, see subgraphs/triage.ts), then `runAgent({ role, prompt })` takes the
// normal dispatch path — model resolution, replay seams, checkpointer,
// workspace tool deps. The adapter returns the role's analysis slot from the
// typed envelope the subgraph produced (Phase 2: `Output.object`).
//
// Runs in the langgraph layer (it adapts SDK-facing dispatch); the dispatch
// module is imported lazily inside `execute` so there is no static import
// cycle (dispatch imports this module to install the executors).
import type { Skill, SkillContext } from "../seams/skill.ts";
import { bindSkillExecutors, type SkillExecutor } from "../seams/skill-registry.ts";

// skill name → role subgraph. Same names by design: each runtime skill is the
// typed contract for exactly one role (tickets 04-10).
const SKILL_ROLES: Readonly<Record<string, string>> = {
  triage: "triage",
  refine: "refine",
  implement: "implement",
  review: "review",
  verify: "verify",
  merge: "merge",
  ci: "ci",
};

// role → envelope analysis slot the adapter returns.
const ANALYSIS_SLOT: Readonly<Record<string, string>> = {
  triage: "triage_analysis",
  refine: "refine_analysis",
  implement: "implement_analysis",
  review: "review_analysis",
  verify: "verification_analysis",
  merge: "merge_analysis",
  ci: "ci_analysis",
};

function workspacePathOf(ctx: SkillContext): string | undefined {
  const ws = ctx.workspace;
  if (ws !== null && typeof ws === "object" && "path" in ws) {
    const path = (ws as { path: unknown }).path;
    if (typeof path === "string") return path;
  }
  return undefined;
}

// Renders the prompt the role subgraph's tool loop receives. The
// `ticket_path`/`current_state` lines come from the context bag when the
// caller supplied them, else are derived from the input (`ticket_id`).
function renderSkillPrompt(role: string, input: Record<string, unknown>, ctx: SkillContext): string {
  const ticketId = String(input.ticket_id ?? "unknown");
  const ticketPath = String(ctx.ticket_path ?? `ticket://${ticketId}`);
  const currentState = String(ctx.current_state ?? "needs-triage");
  const payload = JSON.stringify(input, null, 2);
  return (
    `- ticket_path: ${ticketPath}\n` +
    `- current_state: ${currentState}\n\n` +
    `Skill invocation input (role '${role}'):\n${payload}`
  );
}

async function adaptSkillToSubgraph(
  role: string,
  input: Record<string, unknown>,
  ctx: SkillContext,
): Promise<unknown> {
  const prompt = renderSkillPrompt(role, input, ctx);
  // Lazy import breaks the static cycle: dispatch imports this module to
  // install the executors; `runAgent` is only referenced at call time.
  const { runAgent } = await import("../dispatch.ts");
  const envelope = (await runAgent({
    role,
    prompt,
    cwd: workspacePathOf(ctx),
  })) as unknown as Record<string, unknown>;
  const slot = ANALYSIS_SLOT[role];
  const analysis = slot !== undefined ? envelope[slot] : undefined;
  if (analysis === undefined) {
    return {
      warnings: [
        `skill '${role}' subgraph produced an envelope without a '${slot ?? "analysis"}' slot`,
      ],
      envelope,
    };
  }
  return analysis;
}

function executorFor(name: string): SkillExecutor | undefined {
  const role = SKILL_ROLES[name];
  if (role === undefined) return undefined;
  return async (input, ctx) =>
    adaptSkillToSubgraph(role, (input as Record<string, unknown>) ?? {}, ctx);
}

let wired = false;

// Installs the subgraph adapters into the skill registry. Idempotent per
// process; called by the dispatch primitive before the first dispatch.
export function ensureRuntimeSkillExecutorsWired(): void {
  if (wired) return;
  bindSkillExecutors(executorFor);
  wired = true;
}

// Re-exported for tests that want to assert the adapter shape without
// dispatching.
export type { Skill, SkillContext };