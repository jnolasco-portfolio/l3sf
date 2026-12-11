// Typed contract for the CI runtime skill (ticket ci-audit-trail/02).
//
// The CI role is structurally different from the other six runtime skills:
// the Engine (lib/engine/langgraph/subgraphs/ci.ts) is the deterministic
// agent, not the LLM. This file declares the typed input/output contract
// the dispatcher threads through the CI subgraph.
//
// - `RoleTooling.tools` is `[]` by design: the role's LLM-side narration
//   (the `explain` node in the subgraph) is a pure-text generation step
//   with no workspace access. It cannot read files, run commands, or
//   mutate state. The deterministic Engine owns all read/write of the
//   recipe results.
//
// - `execute: stubExecute("ci")` mirrors the sibling pattern: the runtime
//   executor (`lib/engine/langgraph/skill-executors.ts`) swaps this stub
//   for the role-subgraph adapter at dispatch time so `skill_run` with
//   name `"ci"` resolves to the CI subgraph.
//
// The prompt at `lib/engine/langgraph/prompts/l3sf-ci.md` is the
// human-readable source of truth; these Zod schemas are the typed binding.
import { z } from "../../lib/zod.ts";

import { CiAnalysisSchema } from "../../lib/engine/envelope_impl/schemas.ts";
import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// CI recipe step as the orchestrator declares it. Mirrors
// `CiStepDefinition` from `lib/ci-runner.ts`; the skill input shape
// carries only the fields the runtime needs (no `kind` resolution
// beyond what's already declared on each step).
const CiStepInputSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
  kind: z.enum([
    "implementation",
    "test",
    "static-analysis",
    "security/compliance",
    "infrastructure",
    "dependency",
    "flaky/indeterminate",
  ]),
});

export const CiInputSchema = z.object({
  ticket_id: z.string().min(1),
  // The recorded T11 implementation commit SHA. The Engine refuses to
  // validate any tree other than this one (mirrors the prompt's
  // "Pin `implementation_commit_sha` before any step" hard rule).
  commit_sha: z.string().min(1),
  steps: z.array(CiStepInputSchema),
  cwd: z.string().optional(),
});

export type CiInput = z.infer<typeof CiInputSchema>;

// Output is the canonical `CiAnalysis` envelope slot; the `explain` node
// (ticket 02) may override `reason` post-emit, but the deterministic
// `result` / `failure_classification` / `steps` stay authoritative.
export const CiOutputSchema = CiAnalysisSchema;

export type CiOutput = z.infer<typeof CiOutputSchema>;

// No LLM-side tool access for the CI role. The `explain` node is a
// pure narration layer; the deterministic Engine owns all recipe I/O.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: [],
};

export const ciSkill = makeSkill({
  name: "ci",
  inputSchema: CiInputSchema,
  outputSchema: CiOutputSchema,
  execute: stubExecute("ci"),
});