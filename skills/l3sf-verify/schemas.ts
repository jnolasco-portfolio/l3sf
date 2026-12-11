// Typed contract for the verify runtime skill (spec ID #21-23; ticket 03).
// The role prompt at lib/engine/langgraph/prompts/l3sf-verify.md is the single
// source of truth for the human-readable instructions; these Zod schemas are
// what the verify LangGraph subgraph (ticket 08) binds.
// The runtime consumes these contracts directly: the role subgraph binds
// `RoleTooling`, and the registered Skill's stub execute is swapped for the
// role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
import { z } from "../../lib/zod.ts";

import { VerificationAnalysisSchema } from "../../lib/engine/envelope_impl/schemas.ts";
import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// What a verify invocation operates on: the ticket whose acceptance criteria
// are run, and the exact reviewed commit the verification is pinned to.
export const VerifyInputSchema = z.object({
  ticket_id: z.string().min(1),
  commit_sha: z.string().min(1),
});

export type VerifyInput = z.infer<typeof VerifyInputSchema>;

// The output is the `verification_analysis` envelope slot, reused from the
// canonical envelope schemas so the emit node stamps validated data.
export const VerifyOutputSchema = VerificationAnalysisSchema;

export type VerifyOutput = z.infer<typeof VerifyOutputSchema>;

// The tool surface this role consumes (names from the canonical list in
// lib/engine/seams/tools.ts). Verify reads the implementation, runs the
// acceptance-criteria commands, and inspects the recorded artifacts.
// `write_todo` (ADR-0019) tracks the per-AC verify loop.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: [
    "read_file",
    "search_files",
    "search_content",
    "run_tests",
    "run_typecheck",
    // The environment block. `verification_analysis.environment` requires a
    // non-empty `operating_system` and a `runtime_versions` map, and the
    // prompt names the commands that fill them (`uname -s`,
    // `node --version`). Without a tool that runs a command, the role
    // cannot produce a field its own envelope requires, and it burns its
    // step budget trying: the corridor run of 2026-10-22 saw the verify
    // role call `run_tests` eight times in a row chasing output it could
    // not get, and the anti-thrash storm detector stopped it.
    //
    // `run_tests` is restricted to test runners, so it cannot answer
    // either question.
    "run_command",
    "read_artifact",
    "write_todo",
  ],
};

// Data-only registration payload for lib/engine/seams/skill-registry.ts. The
// `Skill` is built **in-module** so inference resolves the concrete I/O from
// the local schemas (zod v4 shapes don't infer across module boundaries); the
// registry registers this value unchanged; the runtime swaps the stub execute
// for the role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
export const verifySkill = makeSkill({
  name: "verify",
  inputSchema: VerifyInputSchema,
  outputSchema: VerifyOutputSchema,
  execute: stubExecute("verify"),
});