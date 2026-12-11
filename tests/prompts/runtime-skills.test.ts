// Regression pin for the L3SF-runtime prompt consolidation
// (.scratch/prompt-skill-consolidation/). Each prompt file at
// `lib/engine/langgraph/prompts/l3sf-<role>.md` is the single source of truth
// for its role's instructions; the prior `skills/<role>/SKILL.md` files are
// deleted. This test enforces the contract that lets prompts absorb the SKILL
// content: every prompt carries a Preconditions section, references
// `GLOSSARY.md`, does not reference the retired `CONTEXT.md` / `CONTEXT-MAP.md`
// filenames, and the three "chain skills" with an off-engine degradation story
// (triage, refine, research) carry a `## Standalone contract (off-engine
// invocation)` section.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));

// Per-role assertion table. The roles with an off-engine degradation story
// get the `Standalone contract` section requirement; the others (implement,
// review, verify, merge) are exclusively in-process subgraphs.
const PROMPT_ROLE_REQUIREMENTS = {
  triage: {
    path: "lib/engine/langgraph/prompts/l3sf-triage.md",
    requiresStandaloneContract: true,
  },
  research: {
    path: "lib/engine/langgraph/prompts/l3sf-research.md",
    requiresStandaloneContract: true,
  },
  refine: {
    path: "lib/engine/langgraph/prompts/l3sf-refine.md",
    requiresStandaloneContract: true,
  },
  implement: {
    path: "lib/engine/langgraph/prompts/l3sf-implement.md",
    requiresStandaloneContract: false,
  },
  review: {
    path: "lib/engine/langgraph/prompts/l3sf-review.md",
    requiresStandaloneContract: false,
  },
  verify: {
    path: "lib/engine/langgraph/prompts/l3sf-verify.md",
    requiresStandaloneContract: false,
  },
  merge: {
    path: "lib/engine/langgraph/prompts/l3sf-merge.md",
    requiresStandaloneContract: false,
  },
} as const;

for (const [role, { path: relpath, requiresStandaloneContract }] of Object.entries(
  PROMPT_ROLE_REQUIREMENTS,
)) {
  test(`runtime-skills: ${role} prompt at ${relpath}`, () => {
    const text = readFileSync(join(PROJECT_ROOT, relpath), "utf8");

    // Every role's prompt carries a Preconditions section. Triage/research/
    // refine need it for the off-engine precondition refusal; the other
    // four (implement/review/verify/merge) need it for parity even though
    // they have no off-engine degradation story.
    assert.match(
      text,
      /^## Preconditions\s*$/m,
      `${relpath} must carry a ## Preconditions section`,
    );

    if (requiresStandaloneContract) {
      assert.match(
        text,
        /^## Standalone contract \(off-engine invocation\)\s*$/m,
        `${relpath} must carry a ## Standalone contract (off-engine invocation) section`,
      );
    }

    // Reference to GLOSSARY.md is mandatory so the human-facing document
    // graph stays anchored.
    assert.match(
      text,
      /`GLOSSARY\.md`/,
      `${relpath} must reference GLOSSARY.md`,
    );

    // No references to the retired v1.3 CONTEXT.md / CONTEXT-MAP.md files.
    // (The ticket v1.3-glossary-cutover.test.ts pins the same invariant for
    // the SKILL.md files; this is the prompt-side pin.)
    assert.doesNotMatch(
      text,
      /`CONTEXT\.md`/,
      `${relpath} must not reference the retired CONTEXT.md`,
    );
    assert.doesNotMatch(
      text,
      /`CONTEXT-MAP\.md`/,
      `${relpath} must not reference the retired CONTEXT-MAP.md`,
    );
  });
}
