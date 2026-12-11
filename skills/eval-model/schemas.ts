// Local Zod contracts for the eval-model tool (bundled, not a L3SF-runtime
// skill — see SKILL.md's Provenance block). These schemas describe the CLI
// input, the per-probe result records, and the final report. They are NOT
// `Skill<I, O>` contracts: this tool is not registered in the L3SF skill
// registry and the orchestrator never invokes it.
import { z } from "../../lib/zod.ts";

// The five LLM-bound roles the tool can evaluate. `merge` and `ci` are
// deterministic (no LLM probe needed); `research` is a sub-skill composed via
// `skill_run`, not a top-level role.
export const ROLE_NAMES = [
  "triage",
  "refine",
  "implement",
  "review",
  "verify",
] as const;

export const RoleNameSchema = z.enum(ROLE_NAMES);
export type RoleName = z.infer<typeof RoleNameSchema>;

export const ProbeStatusSchema = z.enum(["pass", "fail", "warn", "skip"]);
export type ProbeStatus = z.infer<typeof ProbeStatusSchema>;

export const ProbeResultSchema = z.object({
  // Probe id, e.g. "R_chat", "R_grammar", "R_auto", "R_args_schema",
  // "R_loop", "R_terminal", "R_quote", "R_latency".
  id: z.string().min(1),
  status: ProbeStatusSchema,
  detail: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
});
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

export const LatencyStatsSchema = z.object({
  samples: z.number().int().nonnegative(),
  meanMs: z.number().nonnegative(),
  minMs: z.number().nonnegative(),
  maxMs: z.number().nonnegative(),
});
export type LatencyStats = z.infer<typeof LatencyStatsSchema>;

export const RoleVerdictSchema = z.enum(["pass", "conditional", "fail", "skipped"]);
export type RoleVerdict = z.infer<typeof RoleVerdictSchema>;

export const RoleProbeSummarySchema = z.object({
  role: RoleNameSchema,
  verdict: RoleVerdictSchema,
  probes: z.array(ProbeResultSchema),
  phase1LatencyMs: LatencyStatsSchema.nullable(),
  notes: z.array(z.string()),
});
export type RoleProbeSummary = z.infer<typeof RoleProbeSummarySchema>;

export const PrerequisitesSchema = z.object({
  // True when a repeated identical request reported cached prompt tokens
  // (prompt caching working end-to-end — informational).
  promptCache: z.boolean(),
  // Model size vs VRAM from /v1/models and L3SF_EVAL_VRAM_GB. `unknown` when
  // either side could not be measured.
  sizeFit: z.enum(["fit", "over", "unknown"]),
  modelSizeBytes: z.number().nullable(),
  vramBytes: z.number().nullable(),
  // Opt-in parallel probe (--concurrent). `skipped` when not requested.
  concurrent: z.enum(["pass", "fail", "skipped"]),
  // Share of all HTTP requests that answered 5xx during the run (0..1).
  server5xxRate: z.number().min(0).max(1),
  totalRequests: z.number().int().nonnegative(),
});
export type Prerequisites = z.infer<typeof PrerequisitesSchema>;

export const GlobalVerdictSchema = z.enum(["pass", "conditional", "fail"]);
export type GlobalVerdict = z.infer<typeof GlobalVerdictSchema>;

export const EvalOutputSchema = z.object({
  model: z.string().min(1),
  baseUrl: z.string().min(1),
  globalVerdict: GlobalVerdictSchema,
  perRole: z.array(RoleProbeSummarySchema),
  prerequisites: PrerequisitesSchema,
  summary: z.string(),
  recommendations: z.array(z.string()),
});
export type EvalOutput = z.infer<typeof EvalOutputSchema>;

// The CLI input. Zod defaults mirror the plan's recommended thresholds:
// triage + implement default scope, 30 s tool-phase latency budget, 0.8
// read_file rate, 2 repeated identical calls = stall.
export const EvalInputSchema = z.object({
  model: z.string().min(1),
  baseUrl: z.string().min(1),
  apiKey: z.string().default(""),
  roles: z.array(RoleNameSchema).min(1).default(["triage", "implement"]),
  // Opt-in real-verb run per role (--e2e=<role>). Only `triage` (intake) is
  // wired; other roles return a skipped E2E result.
  e2e: RoleNameSchema.optional(),
  // Body source for the read_file stub and the verbatim-quote check. Absent
  // → DEFAULT_TICKET_BODY from roles.ts.
  ticketPath: z.string().optional(),
  maxPhase1LatencyMs: z.number().positive().default(30000),
  minReadFileRate: z.number().min(0).max(1).default(0.8),
  maxDStallRepeats: z.number().int().positive().default(2),
  format: z.enum(["text", "json", "markdown"]).default("text"),
  ci: z.boolean().default(false),
  concurrent: z.boolean().default(false),
  verbose: z.boolean().default(false),
});
export type EvalInput = z.infer<typeof EvalInputSchema>;

// Internal run record: raw probe results + latency per role, before the
// verdict logic in report.ts turns them into a RoleProbeSummary.
export interface RoleProbeRun {
  readonly role: RoleName;
  readonly results: readonly ProbeResult[];
  readonly phase1LatencyMs: LatencyStats | null;
}