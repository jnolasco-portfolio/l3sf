// Typed contract for the research runtime skill (ADR-0017; ticket ##).
// The role prompt at lib/engine/langgraph/prompts/l3sf-research.md is the single
// source of truth for the human-readable instructions; these Zod schemas are
// what the research LangGraph subgraph binds.
import { z } from "../../lib/zod.ts";

import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// What a research invocation operates on: the ticket refine is processing
// and the feature whose spec is being researched.
export const ResearchInputSchema = z.object({
  ticket_id: z.string().min(1),
  feature: z.string().min(1),
  sections: z.array(z.string().min(1)).min(1),
  web_search_enabled: z.boolean().optional(),
  research_max_results: z.number().int().positive().optional(),
});

export type ResearchInput = z.infer<typeof ResearchInputSchema>;

// The output is a typed ResearchArtifact envelope (ADR-0017).
export const ExternalDependencySchema = z.object({
  name: z.string().min(1),
  context7_id: z.string().nullable(),
  version: z.string().nullable(),
  why: z.string().min(1),
  surface: z.string().nullable(),
  // The URL the surface excerpt was attributed to. Nullable so a record
  // whose lookup did not resolve a source still validates.
  source_url: z.string().nullable(),
});

export const CodebaseAnchorSchema = z.object({
  path: z.string().min(1),
  role: z.string().min(1),
  lines: z.string().nullable(),
});

export const RecommendationSchema = z.object({
  topic: z.string().min(1),
  advice: z.string().min(1),
  rationale: z.string().min(1),
  source_url: z.string().url().nullable(),
});

export const AdrComplianceSchema = z.object({
  adr_id: z.string().regex(/^ADR-\d{4}$/),
  status: z.enum(["compliant", "violation", "ambiguous"]),
  detail: z.string().min(1),
});

export const ResearchArtifactSchema = z.object({
  ticket_id: z.string().min(1),
  feature: z.string().min(1),
  // Per-array caps at 5 (research output verbosity cap, ADR-0017
  // follow-up). Smaller models benefit from explicit caps; the
  // research sub-skill self-limits before reaching this ceiling.
  external_dependencies: z.array(ExternalDependencySchema).max(5),
  codebase_anchors: z.array(CodebaseAnchorSchema).max(5),
  recommendations: z.array(RecommendationSchema).max(5),
  adr_compliance: z.array(AdrComplianceSchema).max(5),
});

export type ExternalDependency = z.infer<typeof ExternalDependencySchema>;
export type CodebaseAnchor = z.infer<typeof CodebaseAnchorSchema>;
export type Recommendation = z.infer<typeof RecommendationSchema>;
export type AdrCompliance = z.infer<typeof AdrComplianceSchema>;
export type ResearchArtifact = z.infer<typeof ResearchArtifactSchema>;

// The tool surface this role consumes (names from the canonical list in
// lib/engine/seams/tools.ts). Research reads the ticket, scans the repo,
// queries context7, and (opt-in) searches the web.
// `write_todo` (ADR-0019) tracks the four collection buckets of the
// ResearchArtifact envelope.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: [
    "read_file",
    "search_files",
    "search_content",
    "context7_query",
    "web_search",
    "write_todo",
  ],
};

// Data-only registration payload for lib/engine/seams/skill-registry.ts.
// The `Skill` is built in-module so inference resolves the concrete I/O from
// the local schemas; the registry registers this value unchanged; the
// runtime swaps the stub execute for the role-subgraph adapter at dispatch
// time (lib/engine/langgraph/skill-executors.ts).
export const researchSkill = makeSkill({
  name: "l3sf-research",
  inputSchema: ResearchInputSchema,
  outputSchema: ResearchArtifactSchema,
  execute: stubExecute("l3sf-research"),
});