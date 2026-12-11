// Skill registry (spec ID #22-23; ticket 03). The single registry table the
// runtime looks skills up from: `defineSkill` creates + registers a
// `Skill<I,O>`, `loadSkill(name)` reads it back. The seven runtime skills are
// registered with typed contracts and stub execute bodies (see the seam's
// `stubExecute`); at dispatch time `bindSkillExecutors` swaps the stubs for
// role adapters (`lib/engine/langgraph/skill-executors.ts`) that route the
// call through the dispatch primitive, so the table always holds a loadable
// skill and the *wired* registry is what a `skill_run` tool call sees.
import { z } from "zod";

import { makeSkill, type Skill, type SkillContext } from "./skill.ts";
import { triageSkill } from "../../../skills/l3sf-triage/schemas.ts";
import { refineSkill } from "../../../skills/l3sf-refine/schemas.ts";
import { researchSkill } from "../../../skills/l3sf-research/schemas.ts";
import { implementSkill } from "../../../skills/l3sf-implement/schemas.ts";
import { reviewSkill } from "../../../skills/l3sf-review/schemas.ts";
import { verifySkill } from "../../../skills/l3sf-verify/schemas.ts";
import { mergeSkill } from "../../../skills/l3sf-merge/schemas.ts";
import { ciSkill } from "../../../skills/l3sf-ci/schemas.ts";

export class SkillNotFoundError extends Error {
  readonly skillName: string;
  constructor(skillName: string) {
    super(`no skill registered under '${skillName}'`);
    this.name = "SkillNotFoundError";
    this.skillName = skillName;
  }
}

export class SkillAlreadyRegisteredError extends Error {
  readonly skillName: string;
  constructor(skillName: string) {
    super(`a skill is already registered under '${skillName}'`);
    this.name = "SkillAlreadyRegisteredError";
    this.skillName = skillName;
  }
}

// The single registry table. Values are erased to the widest usable type:
// callers that need a concrete I/O cast from the runtime contract.
const skillRegistry = new Map<string, Skill<unknown, unknown>>();

function registerSkill(skill: Skill<unknown, unknown>): void {
  if (skillRegistry.has(skill.name)) {
    throw new SkillAlreadyRegisteredError(skill.name);
  }
  skillRegistry.set(skill.name, skill);
}

// Creates a skill and registers it under its name. The `execute` body is the
// only part the subgraph migrations replace; schema-bound skills registered
// this way are immediately loadable.
export function defineSkill<I, O>(definition: {
  name: string;
  inputSchema: z.ZodType<I>;
  outputSchema: z.ZodType<O>;
  execute: (input: I, ctx: SkillContext) => Promise<O>;
}): Skill<I, O> {
  const skill = makeSkill(definition);
  registerSkill(skill as Skill<unknown, unknown>);
  return skill;
}

// Reads a skill back from the registry. Throws `SkillNotFoundError` when the
// name is not registered.
export function loadSkill(name: string): Skill<unknown, unknown> {
  const skill = skillRegistry.get(name);
  if (skill === undefined) {
    throw new SkillNotFoundError(name);
  }
  return skill;
}

// The registered skill names, in registration order. Used by the
// executor-coverage regression test (`skill-executors.ts`) to assert no
// runtime skill is left on its `stubExecute` body after wiring.
export function registeredSkillNames(): string[] {
  return [...skillRegistry.keys()];
}

// A skill execute body at the erased width the registry stores. The concrete
// per-role adapters (`lib/engine/langgraph/skill-executors.ts`) cast to their
// skill's I/O before invoking.
export type SkillExecutor = (input: unknown, ctx: SkillContext) => Promise<unknown>;

// Swaps every registered skill's execute body through `executorFor` (return
// `undefined` to leave a skill on its registered stub). Idempotent by
// contract: the caller decides whether to guard (dispatch wires once per
// process via `ensureRuntimeSkillExecutorsWired`).
export function bindSkillExecutors(
  executorFor: (name: string) => SkillExecutor | undefined,
): void {
  for (const [name, skill] of skillRegistry) {
    const executor = executorFor(name);
    if (executor === undefined) continue;
    const writable = skill as Skill<unknown, unknown> & {
      execute: SkillExecutor;
    };
    writable.execute = executor;
  }
}

// Registers every runtime skill. Each contract was built **in-module** by its
// own `schemas.ts` (see the seam's `makeSkill`): zod v4's variance-annotated
// shapes don't infer across module boundaries, so the `Skill` values already
// carry their concrete I/O when they reach this table. Idempotence is not
// needed — the process registers once at import (see the side-effect below)
// and `registerSkill` refuses duplicates.
export function registerRuntimeSkills(): void {
  registerSkill(triageSkill);
  registerSkill(refineSkill);
  registerSkill(researchSkill);
  registerSkill(implementSkill);
  registerSkill(reviewSkill);
  registerSkill(verifySkill);
  registerSkill(mergeSkill);
  registerSkill(ciSkill);
}

// Side-effect registration, mirroring the retired
// `lib/engine/providers/local.ts` pattern: importing the registry makes every
// runtime skill loadable.
registerRuntimeSkills();