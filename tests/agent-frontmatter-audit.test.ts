// Agent-frontmatter audit tests (ticket 05, revised by ticket 18). Every DSF
// role agent ships a *flat* permission surface so opencode v1.18.31 actually
// exposes the tools the role may use: a `"*": "deny"` object entry makes
// opencode hide the whole tool (bash/write/edit), so the old per-command
// objects silently stripped every allow-list. Per-command policy now lives in
// the engine gate (`lib/engine/harness-gate.ts`), enforced by
// `.opencode/plugins/dsf-gate.ts` from `DSF_ROLE`.
//
// These tests assert the audit's contract:
//   - Every DSF role agent carries plain-string permission frontmatter for
//     `bash` / `edit` / `write` (no object syntax — flat visibility only).
//   - The flat surface per role matches the per-role gate block (visible iff
//     the role's block can allow anything for that tool).
//   - Triage and review are read-only (`bash/edit/write: deny`).
//   - No implicit `ask` left in agent files.
//   - task / webfetch / websearch are denied everywhere.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { getRolePermissionBlock } from "../lib/engine/harness-permissions.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const AGENTS_DIR = join(PROJECT_ROOT, "agents");

const DSF_ROLE_AGENTS = [
  "dsf-triage.md",
  "dsf-refine.md",
  "dsf-implement.md",
  "dsf-review.md",
  "dsf-verify.md",
  "dsf-merge.md",
  "dsf-ci.md",
] as const;

function readAgent(name: (typeof DSF_ROLE_AGENTS)[number]): string {
  return readFileSync(join(AGENTS_DIR, name), "utf8");
}

function extractPermissionText(name: (typeof DSF_ROLE_AGENTS)[number]): string {
  const content = readAgent(name);
  const fmMatch = /^---\n([\s\S]*?)\n---/.exec(content);
  assert.ok(fmMatch !== null, `${name} is missing YAML frontmatter`);
  const frontmatter = fmMatch[1] ?? "";
  const permMatch = /^permission:\n((?:\s{2,}.*\n?)+)/m.exec(frontmatter);
  assert.ok(permMatch !== null, `${name} frontmatter is missing a permission: block`);
  return permMatch[1] ?? "";
}

// A role's flat visibility for a tool: the engine accepts *.ts import paths,
// so matching the audit the harness computes (block that can allow anything).
function hasAnyAllow(role: string, tool: "bash" | "edit" | "write"): boolean {
  const rule = getRolePermissionBlock(role).permission[tool];
  if (typeof rule === "object" && rule !== null) {
    return Object.values(rule).some((a) => a === "allow");
  }
  return rule === "allow";
}

function flatValue(permissionText: string, tool: string): string {
  const m = new RegExp(`^\\s{2,}${tool}:\\s+(allow|deny|ask)\\s*$`, "m").exec(permissionText);
  assert.ok(m !== null, `missing flat ${tool} value`);
  return m[1]!;
}

test("agent frontmatter: every DSF role agent carries a permission block", () => {
  for (const name of DSF_ROLE_AGENTS) {
    assert.ok(extractPermissionText(name).length > 0, `${name} has no permission block`);
  }
});

test("agent frontmatter: bash / edit / write are flat strings, never object syntax", () => {
  // Ticket 18: object syntax with `"*": "deny"` hides the tool in opencode
  // v1.18.31. The per-command allow-lists live in the engine gate now; the
  // agent surface is visibility only.
  for (const name of DSF_ROLE_AGENTS) {
    const permissionText = extractPermissionText(name);
    for (const tool of ["bash", "edit", "write"]) {
      assert.ok(
        !new RegExp(`^\\s{2,}${tool}:\\s*[^\\s(allow|deny|ask)]`, "m").test(permissionText.replace(/\n\s{4,}.*$/gm, "")),
        `${name} has object syntax for ${tool}; use flat string (ticket 18)`,
      );
    }
  }
});

test("agent frontmatter: the flat surface matches the per-role gate block", () => {
  const EXPECTED: Record<string, { bash: string; edit: string; write: string }> = {
    triage: { bash: "deny", edit: "deny", write: "deny" },
    refine: { bash: "deny", edit: "deny", write: "allow" },
    implement: { bash: "allow", edit: "allow", write: "allow" },
    review: { bash: "deny", edit: "deny", write: "deny" },
    verify: { bash: "allow", edit: "deny", write: "deny" },
    merge: { bash: "allow", edit: "deny", write: "deny" },
    ci: { bash: "allow", edit: "deny", write: "deny" },
  };
  for (const name of DSF_ROLE_AGENTS) {
    const role = name.replace(/^dsf-/, "").replace(/\.md$/, "");
    const permissionText = extractPermissionText(name);
    for (const tool of ["bash", "edit", "write"] as const) {
      const expected = EXPECTED[role]![tool];
      assert.equal(
        flatValue(permissionText, tool),
        expected,
        `${name} ${tool} should be ${expected}; the flat surface and the engine gate must agree`,
      );
      assert.equal(
        hasAnyAllow(role, tool) ? "allow" : "deny",
        expected,
        `${name} ${tool}: the gate block ${hasAnyAllow(role, tool) ? "allows" : "denies"} but the frontmatter says ${expected}`,
      );
    }
  }
});

test("agent frontmatter: no implicit `ask` left in any DSF agent", () => {
  for (const name of DSF_ROLE_AGENTS) {
    const permissionText = extractPermissionText(name);
    assert.ok(!/:\s+ask\b/.test(permissionText), `${name} has an implicit 'ask'`);
  }
});

test("agent frontmatter: every DSF agent denies task, webfetch, websearch", () => {
  for (const name of DSF_ROLE_AGENTS) {
    const permissionText = extractPermissionText(name);
    assert.match(permissionText, /task:\s+deny/, `${name} does not deny 'task'`);
    assert.match(permissionText, /webfetch:\s+deny/, `${name} does not deny webfetch by default`);
    assert.match(permissionText, /websearch:\s+deny/, `${name} does not deny websearch by default`);
  }
});

// Tickets 22 & 23 — discipline tests on the agent **prompt body** (not just
// the frontmatter). The engine refuses on stale evidence / empty analysis
// correctly; the bug is workers emitting the wrong shape in the first
// place. The audit must catch a missing discipline line so a regression in
// the prompt is caught at test time, not at run time.
test("prompt body: refine forbids citing non-produced evidence_refs (ticket 22)", () => {
  // Run16 Phase D ticket 01 refine cited the input ticket path as
  // evidence_ref (file the worker only *read*, not produced). Engine
  // refused T06 with stale-evidence. Worker emissions vary; the prompt
  // must encode the discipline so the spelling is deterministic.
  const body = readAgent("dsf-refine.md");
  assert.match(
    body,
    /Never cite a non-produced artifact as evidence/i,
    "dsf-refine.md must forbid citing non-produced artifacts as evidence_refs",
  );
  assert.match(
    body,
    /input ticket path|input ticket file/i,
    "dsf-refine.md must call out the input ticket path as the canonical mis-cite",
  );
  // Must also tell the worker to cite ONLY own output_artifacts.
  assert.match(
    body,
    /only rows of your own `output_artifacts(?:\[\])?`/i,
    "dsf-refine.md must instruct: evidence_refs must be rows of own output_artifacts",
  );
});

test("prompt body: implement forbids an empty implement_analysis (ticket 23)", () => {
  // Run16 Phase D ticket 01 implement emitted an envelope with no
  // implement_analysis block at all. Engine refused T11. Worker emissions
  // vary; the prompt must require one of commits or scope_change.
  const body = readAgent("dsf-implement.md");
  assert.match(
    body,
    /Never return an empty `implement_analysis`/i,
    "dsf-implement.md must forbid an empty implement_analysis block",
  );
  assert.match(
    body,
    /exactly one of `commits`[\s\S]*`scope_change`/i,
    "dsf-implement.md must require exactly one of `commits` or `scope_change`",
  );
  // 'No changes' must use scope_change, not be silent.
  assert.match(
    body,
    /no changes.{0,40}scope_change/i,
    "dsf-implement.md must direct an honest no-changes answer into scope_change",
  );
});

// Ticket 25 — generalize the discipline rules to every DSF role agent.
// Tickets 22 (stale evidence), 23 (empty analysis), and 24 (missing
// artifact_id) all surfaced at the same worker-emit gap. The fix pattern
// (a prompt discipline rule that the worker cannot omit) is the same
// across roles. Generalize the audit so any role missing a discipline
// rule trips a test before the next E2E run does.
const ROLE_ANALYSIS_FIELD: Record<string, string> = {
  triage: "triage_analysis",
  ci: "ci_analysis",
  refine: "refine_analysis",
  implement: "implement_analysis",
  review: "review_analysis",
  verify: "verification_analysis",
  merge: "merge_analysis",
};

test("prompt body: every DSF role agent forbids non-produced evidence_refs (ticket 25)", () => {
  for (const name of DSF_ROLE_AGENTS) {
    const body = readAgent(name);
    assert.match(
      body,
      /Never cite a non-produced artifact as evidence/i,
      `${name} must forbid non-produced evidence_refs (ticket 22 / 25)`,
    );
  }
});

test("prompt body: every DSF role agent forbids an empty <role>_analysis (ticket 25)", () => {
  for (const name of DSF_ROLE_AGENTS) {
    const role = name.replace(/^dsf-/, "").replace(/\.md$/, "");
    const field = ROLE_ANALYSIS_FIELD[role];
    assert.ok(field, `no analysis-field mapping for role ${role}`);
    const body = readAgent(name);
    const re = new RegExp(`Never return an empty \`${field}\``, "i");
    assert.match(body, re, `${name} must forbid an empty ${field} block (ticket 23 / 25)`);
  }
});

test("prompt body: every DSF role agent requires artifact_id on output_artifacts (ticket 25)", () => {
  for (const name of DSF_ROLE_AGENTS) {
    const body = readAgent(name);
    assert.match(
      body,
      /Every `output_artifacts(?:\[\])?` row must carry `artifact_id`/i,
      `${name} must require artifact_id on output_artifacts (ticket 24 / 25)`,
    );
  }
});