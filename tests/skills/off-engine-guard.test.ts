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
  // Reads the SKILL.md for a non-runtime DSF skill. Runtime roles
  // (triage/research/refine/implement/review/verify/merge) have migrated
  // their markdown into `lib/engine/langgraph/prompts/<slug>.md` per the
  // prompt-skill-consolidation work; their content is read below via
  // `readPrompt` once each migration lands.
  return readFileSync(
    join(PROJECT_ROOT, "skills", slug, "SKILL.md"),
    "utf8",
  );
}

function readPrompt(slug: string): string {
  return readFileSync(
    join(PROJECT_ROOT, "lib/engine/langgraph/prompts", `${slug}.md`),
    "utf8",
  );
}

const TO_SPEC = readSkill("dsf-to-spec");
const REFINE = readPrompt("dsf-refine");
const RESEARCH = readPrompt("dsf-research");
const TO_TICKETS = readSkill("dsf-to-tickets");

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

test("dsf-to-spec contract: the intent's criteria section holds one subsection per requirement", () => {
  // ADR-0031: the intent's criteria section may group its criteria by
  // requirement; the bridge's refine carries the grouping into the durable
  // spec, and the ticket producer cuts one ticket per group.
  assert.match(
    TO_SPEC,
    /one `### ` subsection per requirement/i,
    "dsf-to-spec must state the expected shape of the intent's criteria section",
  );
  assert.match(
    TO_SPEC,
    /headed by that requirement'?s id/i,
    "dsf-to-spec must state that the subsection is headed by the requirement's id",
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

test("dsf-research hard rules: precondition refusal documented", () => {
  assert.match(
    RESEARCH,
    /Precondition refusal:/,
    "dsf-research Hard rules must include a Precondition refusal rule",
  );
  // The "Precondition tool absent" phrasing lives in the ## Preconditions
  // paragraph, not a standalone table.
  assert.match(
    RESEARCH,
    /Precondition tool absent/,
    "dsf-research ## Preconditions must name the Precondition tool absent case",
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

// --- ADR-0028: spec-workflow bridge tools, chain-skill refusal preserved ---

test("ADR-0028: the chain skills still refuse the auto-chain off-engine (regression pin)", () => {
  // The three chain skills that have an auto-chain (dsf-to-spec →
  // dsf-refine → dsf-research) must keep their precondition refusal. A
  // future change that silently relaxes any of these breaks the
  // off-engine contract this ADR preserves. `dsf-to-tickets` is a
  // single-step skill with no auto-chain; it is pinned separately.
  for (const [slug, body] of [
    ["dsf-to-spec", TO_SPEC],
    ["dsf-refine", REFINE],
    ["dsf-research", RESEARCH],
  ] as const) {
    assert.match(body, /## Preconditions/, `${slug} must keep its Preconditions section`);
    assert.match(body, /Precondition refusal/, `${slug} must keep the precondition refusal wording`);
    assert.match(
      body,
      /dsf run --prompt|dsf tui/,
      `${slug} precondition refusal must name the engine invocation path`,
    );
  }
});

test("ADR-0028: bridge tools/list includes dsf_refine and dsf_to_tickets (via stub seam)", async () => {
  // The MCP bridge's advertised set must include the spec-workflow tools
  // alongside the read-only subset. We import the server module lazily so
  // a missing seam client doesn't crash the test runner; the stubbed
  // `createMcpServer({})` returns a server whose advertisedTools is the
  // full partition projection.
  const { createMcpServer } = await import("../../lib/mcp/server.ts");
  const server = createMcpServer();
  const names = new Set(server.advertisedTools.map((t) => t.name));
  assert.ok(names.has("dsf_refine"), "bridge must advertise dsf_refine");
  assert.ok(names.has("dsf_to_tickets"), "bridge must advertise dsf_to_tickets");
});

test("ADR-0028: dsf-to-tickets is a single-step skill (no auto-chain) — pinning the contract", () => {
  // dsf-to-tickets does not have a `## Preconditions` section because it
  // is a single-step skill: it slices a spec into tickets and stops. The
  // pin below asserts that it has not grown an auto-chain (e.g. silently
  // started calling dsf-refine or dsf-research), which would re-introduce
  // the silent-degradation bug the off-engine contract prevents.
  assert.doesNotMatch(TO_TICKETS, /Auto-invoke|auto-invoke/, "dsf-to-tickets must not auto-invoke another skill");
  // It is, however, a chain skill by intent — it lives in the chain — so
  // the off-engine contract still applies: it cannot reach skill_run, and
  // the off-engine-skill-contract.md doc pins its off-engine behaviour.
  assert.match(TO_TICKETS, /matt-pocock|tracer-bullet/);
});

test("ADR-0028: off-engine-skill-contract.md documents the spec-workflow tool set", () => {
  const doc = readFileSync(
    join(PROJECT_ROOT, "docs", "agents", "off-engine-skill-contract.md"),
    "utf8",
  );
  assert.match(
    doc,
    /## Spec workflow tool set/,
    "doc must have a 'Spec workflow tool set' section",
  );
  assert.match(doc, /SPEC_WORKFLOW_TOOL_NAMES/, "doc must name the constant");
  assert.match(doc, /`dsf_refine`/, "doc must name dsf_refine");
  assert.match(doc, /`dsf_to_tickets`/, "doc must name dsf_to_tickets");
  assert.match(doc, /Three-set partition|three-set partition/, "doc must describe the partition invariant");
});