// Skill seam (spec ID #21, #22; ticket 01). A `Skill<I, O>` is a
// framework-independent typed contract: input/output Zod schemas plus an
// `execute` function. The markdown SKILL.md files stay as the human-readable
// view; these typed contracts are what the runtime skill executors bind
// (ticket 03 turns each runtime skill into a `Skill` instance).
//
// Pure types + Zod only — no dependency on LangGraph, Vercel AI SDK, or any
// worker runtime. The concrete skill registry (`defineSkill`, `loadSkill`)
// lands with ticket 03; this seam only declares the shape every skill must
// satisfy.
import { z } from "zod";

// The Zod schema for a skill's *config* (per-call options the Engine can
// validate). Skills that ship no options validate against an empty object.
export const SkillConfigSchema = z
  .object({
    // Bounded retry budget for the skill's own run (spec ID #9); the
    // default of 2 applies when unset.
    retryBudget: z.number().int().min(0).max(10).optional(),
    // Optional per-skill model hint passed to the provider (spec § open
    // question: per-role model config). Absent → provider default.
    model: z.string().min(1).optional(),
  })
  .strict();

export type SkillConfig = z.infer<typeof SkillConfigSchema>;

// The execution context handed to `execute`. The workspace is the typed IO
// boundary every skill operates on (spec ID #16); the audit log stays the
// engine's stdout logger — skills never write to the ticket `## Audit`.
export interface SkillContext {
  readonly workspace: unknown;
  readonly config?: SkillConfig;
  // Free-form context bag (feature slug, ticket path, prompt args, ...).
  // Typed as an opaque record so a skill can carry role-specific context
  // without dragging the engine's types into the seam.
  readonly [key: string]: unknown;
}

export interface Skill<I, O> {
  readonly name: string;
  readonly inputSchema: z.ZodType<I>;
  readonly outputSchema: z.ZodType<O>;
  execute(input: I, ctx: SkillContext): Promise<O>;
}

// Pure factory for a `Skill<I, O>` (spec ID #22; ticket 03). Kept in the seam
// — not the registry — so the per-role `schemas.ts` modules can build their
// `Skill` **in-module**, where TypeScript's inference resolves the concrete
// I/O from the local ZodObject values (zod v4's variance-annotated shapes do
// not infer across module boundaries). The registry (skill-registry.ts) uses
// the same factory for `defineSkill`.
export function makeSkill<I, O>(definition: {
  name: string;
  inputSchema: z.ZodType<I>;
  outputSchema: z.ZodType<O>;
  execute: (input: I, ctx: SkillContext) => Promise<O>;
}): Skill<I, O> {
  return {
    name: definition.name,
    inputSchema: definition.inputSchema,
    outputSchema: definition.outputSchema,
    execute: definition.execute,
  };
}

// The registrable-but-unwired body every runtime skill ships until its
// execute is bound by the runtime skill executors
// (`lib/engine/langgraph/skill-executors.ts`), which route the call through
// the dispatch primitive to the role's host.
// Returns `Promise<never>` so the stub satisfies any `Promise<O>`.
export function stubExecute(name: string): (input: unknown, ctx: SkillContext) => Promise<never> {
  return async () => {
    throw new Error(
      `skill '${name}' execute is not wired yet: the runtime skill executors ` +
        `(lib/engine/langgraph/skill-executors.ts) supply the real body`,
    );
  };
}