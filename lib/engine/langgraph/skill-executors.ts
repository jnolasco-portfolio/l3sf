// Runtime skill executors (remediation of the ticket-03 `stubExecute` bodies).
//
// A skill run is an adapter over the corresponding role (decision 3 of the
// review remediation: `skill.execute(input, ctx)` = the role's dispatch driven
// through the dispatch primitive). `ensureRuntimeSkillExecutorsWired`
// swaps the six registered stub executes for these adapters once per process;
// the swap mutates the registry's `Skill` objects in place (the registry is
// the single table `skill_run` reads from), and `wiredToolCatalog`'s
// `skill_run` body resolves `loadSkill(name).execute` after the swap, so a
// tool call to `skill_run { name: "triage", ... }` executes the triage role
// over the skill's typed input.
//
// The skill input (`{ ticket_id, request, ... }`) is rendered into the prompt
// contract the roles consume (`ticket_path:` / `current_state:` lines), then
// `runAgent({ role, prompt })` takes the normal dispatch path — model
// resolution, replay seams, checkpointer, workspace tool deps. The adapter
// returns the role's analysis slot from the typed envelope the dispatch
// produced.
//
// Since ADR-0030 the model-loop roles are hosted by the opencode carrier, so
// the dispatch path ends at the carrier rather than at a role subgraph; the
// deterministic roles (`ci`, `merge`) still run as subgraphs.
//
// Runs in the langgraph layer (it adapts dispatch); the dispatch
// module is imported lazily inside `execute` so there is no static import
// cycle (dispatch imports this module to install the executors).
import type { Skill, SkillContext } from "../seams/skill.ts";
import { bindSkillExecutors, registeredSkillNames, type SkillExecutor } from "../seams/skill-registry.ts";
import { researchArtifactOf as unwrapResearchArtifact } from "../research-artifact.ts";

// skill name → role subgraph. Same names by design: each runtime skill is the
// typed contract for exactly one role (tickets 04-10). `research` is the one
// exception: it registers under `"l3sf-research"` (skills/l3sf-research/schemas.ts)
// rather than the bare role name, matching the name refine's prompt passes to
// `skill_run('l3sf-research', ...)` (ADR-0017).
const SKILL_ROLES: Readonly<Record<string, string>> = {
  triage: "triage",
  refine: "refine",
  "l3sf-research": "research",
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
  // The research subgraph has no `ANALYSIS_SLOT`: it returns a synthetic
  // refine envelope whose single `output_artifacts[0].content` is the JSON
  // `ResearchArtifact` (see `lib/engine/dispatch.ts:runResearchSubgraph`).
  // The skill's declared output schema is that artifact, so unwrap the
  // content instead of reading an envelope analysis slot.
  if (role === "research") {
    const artifact = researchArtifactOf(envelope);
    if (artifact === undefined) {
      return {
        warnings: [
          "skill 'l3sf-research' subgraph produced no research artifact to return",
        ],
        envelope,
      };
    }
    return artifact;
  }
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

// Unwraps the `ResearchArtifact` from the synthetic envelope
// `runResearchSubgraph` returns: `output_artifacts[0].content` is the
// JSON-encoded artifact. Returns `undefined` when the envelope carries no
// usable artifact so the caller can fall back to the warning shape.
function researchArtifactOf(
  envelope: Record<string, unknown>,
): unknown | undefined {
  return unwrapResearchArtifact(envelope);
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

// Registered runtime skills that `executorFor` does not cover, i.e. skills
// left on their `stubExecute` body after wiring. Empty is the healthy state;
// the regression test at `tests/engine/langgraph/skill-executors.test.ts`
// pins it so a runtime skill added to the registry without a `SKILL_ROLES`
// entry fails the build (QA 2026-10-16: `l3sf-research` was silently unbound).
export function unboundRuntimeSkillNames(): string[] {
  return registeredSkillNames().filter((name) => executorFor(name) === undefined);
}

// Re-exported for tests that want to assert the adapter shape without
// dispatching.
export type { Skill, SkillContext };