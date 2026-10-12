// Off-engine skill contract — verifies the precondition refusal and standalone
// contract are documented in each dsf-* skill that depends on engine tools
// (skill_run, context7_query, web_search). The bug at
// `.scratch/qa-e2e-2026-10-11/bug-reports/01-engine-tool-surface-missing-off-engine.md`
// flagged silent degradation when these tools are absent; the fix is refusal
// at the precondition boundary plus a documented contract for the off-engine
// branch.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function readSkill(slug: string): string {
  return readFileSync(
    join(PROJECT_ROOT, "skills", slug, "SKILL.md"),
    "utf8",
  );
}

const TO_SPEC = readSkill("dsf-to-spec");
const REFINE = readSkill("dsf-refine");
const RESEARCH = readSkill("dsf-research");

test("dsf-to-spec precondition: documents skill_run as required, names dsf run / dsf tui path", () => {
  assert.match(TO_SPEC, /## Preconditions/, "dsf-to-spec must have a Preconditions section");
  assert.match(TO_SPEC, /`skill_run`/, "dsf-to-spec must name skill_run in its Preconditions");
  assert.match(TO_SPEC, /dsf run --prompt/, "dsf-to-spec precondition refusal must name dsf run --prompt");
  assert.match(TO_SPEC, /dsf tui/, "dsf-to-spec precondition refusal must name dsf tui");
  assert.match(
    TO_SPEC,
    /off-engine-skill-contract\.md/,
    "dsf-to-spec must link the standalone contract doc",
  );
});

test("dsf-to-spec standalone contract: writes intent.md only, no spec.md, no auto-chain", () => {
  assert.match(
    TO_SPEC,
    /## Standalone contract/,
    "dsf-to-spec must have a Standalone contract section",
  );
  assert.match(TO_SPEC, /intent\.md`?\s+only/, "dsf-to-spec standalone contract must say intent.md only");
  assert.match(
    TO_SPEC,
    /Does \*\*not\*\* .*spec\.md|does \*\*not\*\* .*spec\.md/i,
    "dsf-to-spec standalone contract must forbid spec.md writes off-engine",
  );
  assert.match(
    TO_SPEC,
    /Does \*\*not\*\* auto-invoke `dsf-refine`/,
    "dsf-to-spec standalone contract must name the auto-chain refusal",
  );
});

test("dsf-to-spec hard rules: precondition refusal rule documented", () => {
  assert.match(
    TO_SPEC,
    /\*\*Precondition refusal\*\*:/,
    "dsf-to-spec Hard rules must include a Precondition refusal rule",
  );
});

test("dsf-refine precondition: documents skill_run as required, names dsf run / dsf tui path", () => {
  assert.match(REFINE, /## Preconditions/, "dsf-refine must have a Preconditions section");
  assert.match(REFINE, /`skill_run`/, "dsf-refine must name skill_run in its Preconditions");
  assert.match(REFINE, /dsf run --prompt/, "dsf-refine precondition refusal must name dsf run --prompt");
  assert.match(REFINE, /dsf tui/, "dsf-refine precondition refusal must name dsf tui");
  assert.match(
    REFINE,
    /off-engine-skill-contract\.md/,
    "dsf-refine must link the standalone contract doc",
  );
});

test("dsf-refine standalone contract: skips research phase, no spec.md", () => {
  assert.match(
    REFINE,
    /## Standalone contract/,
    "dsf-refine must have a Standalone contract section",
  );
  assert.match(
    REFINE,
    /Does \*\*not\*\* auto-invoke `dsf-research`/,
    "dsf-refine standalone contract must skip the research phase",
  );
  assert.match(
    REFINE,
    /Does \*\*not\*\* .*spec\.md|does \*\*not\*\* .*spec\.md/i,
    "dsf-refine standalone contract must forbid spec.md writes off-engine",
  );
});

test("dsf-refine hard rules: precondition refusal rule documented", () => {
  assert.match(
    REFINE,
    /Precondition refusal:/,
    "dsf-refine Hard rules must include a Precondition refusal rule",
  );
});

test("dsf-research precondition: documents context7_query and web_search, names dsf run / dsf tui path", () => {
  assert.match(RESEARCH, /## Preconditions/, "dsf-research must have a Preconditions section");
  assert.match(RESEARCH, /`context7_query`/, "dsf-research must name context7_query in its Preconditions");
  assert.match(RESEARCH, /`web_search`/, "dsf-research must name web_search in its Preconditions (opt-in)");
  assert.match(RESEARCH, /dsf run --prompt/, "dsf-research precondition refusal must name dsf run --prompt");
  assert.match(RESEARCH, /dsf tui/, "dsf-research precondition refusal must name dsf tui");
  assert.match(
    RESEARCH,
    /off-engine-skill-contract\.md/,
    "dsf-research must link the standalone contract doc",
  );
});

test("dsf-research standalone contract: null context7 results, no harness-native web_search", () => {
  assert.match(
    RESEARCH,
    /## Standalone contract/,
    "dsf-research must have a Standalone contract section",
  );
  assert.match(
    RESEARCH,
    /context7_id: null/,
    "dsf-research standalone contract must return null context7_id",
  );
  assert.match(
    RESEARCH,
    /harness-native tooling/,
    "dsf-research standalone contract must forbid harness-native web_search",
  );
});

test("dsf-research failure modes + hard rules: precondition refusal documented", () => {
  assert.match(
    RESEARCH,
    /Precondition tool absent/,
    "dsf-research Failure modes table must include the precondition-absent row",
  );
  assert.match(
    RESEARCH,
    /Precondition refusal:/,
    "dsf-research Hard rules must include a Precondition refusal rule",
  );
});

test("AGENTS.md 'Agent skills' block has the off-engine skill contract pointer", () => {
  const agents = readFileSync(join(PROJECT_ROOT, "AGENTS.md"), "utf8");
  assert.match(
    agents,
    /\*\*Off-Engine skill contract\.\*\*/,
    "AGENTS.md 'Agent skills' block must include the off-engine pointer",
  );
  assert.match(
    agents,
    /docs\/agents\/off-engine-skill-contract\.md/,
    "AGENTS.md must link the standalone contract doc",
  );
});

test("docs/agents/off-engine-skill-contract.md exists and describes the contract end-to-end", () => {
  const doc = readFileSync(
    join(PROJECT_ROOT, "docs", "agents", "off-engine-skill-contract.md"),
    "utf8",
  );
  assert.match(doc, /^# Off-Engine Skill Contract/m, "doc must have the H1");
  assert.match(doc, /dsf-to-spec/);
  assert.match(doc, /dsf-refine/);
  assert.match(doc, /dsf-research/);
  assert.match(doc, /dsf run --prompt/);
  assert.match(doc, /dsf tui/);
  assert.match(doc, /context7_query/, "doc must name the missing-tool vocabulary");
  assert.match(doc, /skill_run/, "doc must name the auto-chain tool");
});

test("docs/agents/off-engine-skill-contract.md describes the partial read-only MCP bridge (ticket 03)", () => {
  const doc = readFileSync(
    join(PROJECT_ROOT, "docs", "agents", "off-engine-skill-contract.md"),
    "utf8",
  );
  assert.match(
    doc,
    /## The partial read-only MCP bridge/,
    "doc must have a 'partial read-only MCP bridge' section",
  );
  assert.match(doc, /bin\/dsf-mcp\.ts/, "doc must name the bridge entry point");
  // The subset is named explicitly in the doc.
  for (const tool of [
    "read_file",
    "search_files",
    "search_content",
    "context7_query",
    "web_search",
    "list_artifacts",
    "read_artifact",
  ]) {
    assert.match(doc, new RegExp(`\`${tool}\``), `doc must name the ${tool} tool`);
  }
  // The absent state-mutating tools are also named.
  for (const tool of [
    "skill_run",
    "apply_patch",
    "create_commit",
    "run_tests",
    "run_typecheck",
    "inspect_git_diff",
    "write_todo",
  ]) {
    assert.match(doc, new RegExp(`\`${tool}\``), `doc must name the absent ${tool} tool`);
  }
  // The precondition-guard relationship is preserved.
  assert.match(
    doc,
    /compatible with.*precondition guard|precondition guard.*compatible/i,
    "doc must say the bridge is compatible with (not a replacement for) the precondition guard",
  );
});