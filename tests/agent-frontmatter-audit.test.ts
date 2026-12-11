// Role-prompt-body audit tests (tickets 22/23/25, revised by ticket 13).
// Every workflow role's prompt ships in the engine bundle at
// `lib/engine/langgraph/prompts/l3sf-<role>.md` — the files `renderPrompt`
// actually reads at dispatch time. These tests enforce prompt **discipline**
// on the bundle: the engine refuses on stale evidence / empty analysis /
// missing artifact_id correctly, so the real bug is workers emitting the
// wrong shape in the first place; the audit must catch a missing discipline
// line so a regression in the prompt is caught at test time, not at run time.
//
// The opencode-facing frontmatter audit (the flat permission surface that
// shipped inside the retired `agents/l3sf-*.md` + `.opencode/agents/`
// symlinks) was removed with ticket 13 / ADR-0011 — opencode no longer
// consumes these prompts as agents. The per-role permission policy still
// lives in the engine gate and is pinned by `tests/engine/harness-gate.test.ts`.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { parseRolePromptSections } from "../lib/engine/langgraph/role-prompt-sections.ts";
import { TOOL_CATALOG } from "../lib/engine/seams/tools.ts";
import { parseResolvedDependencies } from "../lib/resolved-dependencies.ts";

function stripFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/u, "");
}

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PROMPTS_DIR = join(PROJECT_ROOT, "lib", "engine", "langgraph", "prompts");

const L3SF_ROLE_PROMPTS = [
  "l3sf-triage.md",
  "l3sf-refine.md",
  "l3sf-implement.md",
  "l3sf-review.md",
  "l3sf-verify.md",
  "l3sf-merge.md",
  "l3sf-ci.md",
] as const;

// `l3sf-research.md` is a role prompt that is deliberately outside
// `L3SF_ROLE_PROMPTS` — the research subgraph emits a `research_artifact`
// envelope (`lib/engine/langgraph/subgraphs/research.ts`), not a
// `<role>_analysis` field, so the discipline rules keyed on
// `ROLE_ANALYSIS_FIELD` do not apply to it. It still has a role-prompt file
// to read and a `## Phase-1 user prompt` section to carry.
type RolePromptName = (typeof L3SF_ROLE_PROMPTS)[number] | "l3sf-research.md";

function readRolePrompt(name: RolePromptName): string {
  return readFileSync(join(PROMPTS_DIR, name), "utf8");
}

// The tool description the model reads at dispatch time — the channel a
// prompt rule and a tool schema can disagree on.
function readToolDescription(name: "write_file" | "apply_patch"): string {
  return TOOL_CATALOG[name].description;
}

// Tickets 22 & 23 — discipline tests on the role prompt **body**. The engine
// refuses on stale evidence / empty analysis correctly; the bug is workers
// emitting the wrong shape in the first place. The audit must catch a missing
// discipline line so a regression in the prompt is caught at test time, not
// at run time.
test("prompt body: refine forbids citing non-produced evidence_refs (ticket 22)", () => {
  // Run16 Phase D ticket 01 refine cited the input ticket path as
  // evidence_ref (file the worker only *read*, not produced). Engine
  // refused T06 with stale-evidence. Worker emissions vary; the prompt
  // must encode the discipline so the spelling is deterministic.
  const body = readRolePrompt("l3sf-refine.md");
  assert.match(
    body,
    /Never cite a non-produced artifact as evidence/i,
    "l3sf-refine.md must forbid citing non-produced artifacts as evidence_refs",
  );
  assert.match(
    body,
    /input ticket path|input ticket file/i,
    "l3sf-refine.md must call out the input ticket path as the canonical mis-cite",
  );
  // Must also tell the worker to cite ONLY own output_artifacts.
  assert.match(
    body,
    /only rows of your own `output_artifacts(?:\[\])?`/i,
    "l3sf-refine.md must instruct: evidence_refs must be rows of own output_artifacts",
  );
});

test("prompt body: implement forbids an empty implement_analysis (ticket 23)", () => {
  // Run16 Phase D ticket 01 implement emitted an envelope with no
  // implement_analysis block at all. Engine refused T11. Worker emissions
  // vary; the prompt must require one of commit_sha or scope_change.
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /Never return an empty `implement_analysis`/i,
    "l3sf-implement.md must forbid an empty implement_analysis block",
  );
  assert.match(
    body,
    /exactly one of three states/i,
    "l3sf-implement.md must require the analysis to be in exactly one of three states",
  );
  // 'No changes' must name a state, not be silent.
  assert.match(
    body,
    /honest no-changes answer is state 2 or state 3/i,
    "l3sf-implement.md must direct an honest no-changes answer into a named state",
  );
});

// Ticket `implement-frame-pin/01` (sweep qa-e2e-quick-2026-10-19-rerun, bug
// 03): the Implement role prompt never pinned the envelope-frame field the
// Orchestrator handshakes on (`orchestrator-decide.ts` Step 3 refuses any
// envelope whose `current_state_observed` differs from the live ticket
// state). Two live T11 dispatches failed on this gap: one envelope hit the
// parse refusal, one invented a timestamp for the unpinned field and was
// rejected as a stale observation. Sibling role prompts (ci/review/verify/
// merge) pin their frame values; implement must too.
test("prompt body: implement pins the envelope frame fields the Orchestrator reads (implement-frame-pin/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /`current_state_observed: "ready-to-implement"`/,
    'l3sf-implement.md must pin current_state_observed: "ready-to-implement"',
  );
  assert.match(
    body,
    /`agent: "l3sf-implement"`/,
    'l3sf-implement.md must pin agent: "l3sf-implement" in the envelope frame',
  );
  assert.match(
    body,
    /`kind: "implement"`/,
    'l3sf-implement.md must pin kind: "implement" in the envelope frame',
  );
  assert.match(
    body,
    /frame `status` to `human_decision_required`/,
    "l3sf-implement.md must pin the T12 frame status: human_decision_required",
  );
  // Stale field names must not survive the fix: the analysis slot carries a
  // single `commit_sha` (not a commits[] array), and the frame carries
  // `status` / `reason` directly (no `agent_result` nesting).
  assert.doesNotMatch(
    body,
    /`commits\[\]`|`files_touched`|`tdd_seams`/,
    "l3sf-implement.md must not name analysis-slot fields that do not exist",
  );
  assert.doesNotMatch(
    body,
    /`agent_result\.(status|reason)`/,
    "l3sf-implement.md must name the frame fields directly, not agent_result.*",
  );
});

// Ticket `implement-leverage-context7/01`: the implement Sub-agent must
// consume the refined library bindings (`**Resolved Libraries:**`,
// `**Research:**`) before any code edit. The Library grounding section
// uses write_todo to enumerate each resolved library as an observable
// step, and the T12 block gains an explicit Library surface contradiction
// trigger so surface mismatches surface to the human gate instead of
// widening the work in silence.
test("prompt body: implement names Resolved Libraries and Research preamble fields (ticket 01)", () => {
  // The implement Sub-agent reads spec.md directly, but the ticket
  // preamble mirrors spec.md's External Dependencies via
  // `**Resolved Libraries:**` (the cap-5 entries refine resolved via
  // l3sf-research) and the `**Research:**` provenance line. The prompt
  // must name both so the agent knows to consume them at the Library
  // grounding step.
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /\*\*Resolved Libraries:\*\*/,
    "l3sf-implement.md Inputs section must name the **Resolved Libraries:** preamble field",
  );
  assert.match(
    body,
    /\*\*Research:\*\*/,
    "l3sf-implement.md Inputs section must name the **Research:** preamble field",
  );
});

test("prompt body: implement carries a Library grounding (write_todo workflow) section (ticket 01)", () => {
  // The grounding workflow enumerates each resolved library as a
  // write_todo item and consumes the surface hint before any code edit.
  // The section heading and body tokens must be present so the
  // discipline survives a future prompt rewrite.
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /## Library grounding \(write_todo workflow\)/,
    "l3sf-implement.md must carry a '## Library grounding (write_todo workflow)' section",
  );
  // The section body must reference the tool and the research surface
  // hint. The section ends at the next `## ` heading or end of file.
  const sectionMatch = /## Library grounding \(write_todo workflow\)([\s\S]*?)(?=\n## |\n*$)/.exec(body);
  assert.ok(
    sectionMatch !== null,
    "l3sf-implement.md Library grounding section must have a body",
  );
  assert.match(
    sectionMatch![1]!,
    /write_todo/,
    "l3sf-implement.md Library grounding section body must contain the literal 'write_todo'",
  );
  assert.match(
    sectionMatch![1]!,
    /surface/,
    "l3sf-implement.md Library grounding section body must contain the literal 'surface'",
  );
});

test("prompt body: implement grounds via context7_query (ticket 02, roletooling-context7-pin-drift)", () => {
  // The schema map (RoleTooling.tools, skills/l3sf-implement/schemas.ts)
  // has carried `context7_query` since b82ed6b, but its prompt consumers
  // lagged until ticket 02 of roletooling-context7-pin-drift: the
  // allowlist line still listed 10 tools and the Library grounding step
  // jumped straight to the node_modules fallback — so a model honoring
  // the prompt literally would never call the bound tool. Pin both the
  // allowlist line (the map-order string ending the tool list) and the
  // grounding call so a future map expansion cannot desync the prompt
  // again.
  //
  // Ticket `dependency-resolution-grounding/06` reversed the second half of
  // this pin: the grounding step now reads the surface the spec pins
  // instead of making a live context7 call. The allowlist still names the
  // tool — it is available for a surface the spec does not pin — so the
  // allowlist assertion below is unchanged.
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /`context7_query`. Everything else is denied/,
    "l3sf-implement.md tool allowlist must name context7_query last, in RoleTooling.tools order, before the denial sentence",
  );
  const sectionMatch = /## Library grounding \(write_todo workflow\)([\s\S]*?)(?=\n## |\n*$)/.exec(body);
  assert.ok(
    sectionMatch !== null,
    "l3sf-implement.md Library grounding section must have a body",
  );
  assert.doesNotMatch(
    sectionMatch![1]!,
    /`context7_query`/,
    "l3sf-implement.md Library grounding section must not make a live context7 call — the surface is read from the spec",
  );
  assert.match(
    sectionMatch![1]!,
    /read the entry's pinned surface/,
    "l3sf-implement.md Library grounding section must read the pinned surface from the spec",
  );
  assert.match(
    sectionMatch![1]!,
    /`node_modules\/<name>\/`/,
    "l3sf-implement.md Library grounding section must keep the installed-package read as the documented fallback",
  );
});

test("prompt body: implement grounds from the spec, not the network (dependency-resolution-grounding/06)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  const sectionMatch = /## Library grounding \(write_todo workflow\)([\s\S]*?)(?=\n## |\n*$)/.exec(body);
  assert.ok(sectionMatch !== null);
  const section = sectionMatch![1]!;

  // The spec is the source of the surface.
  assert.match(
    section,
    /`## External Dependencies` carries, per dependency, the resolved version, the context7 id, the canonical documentation excerpt/,
    "the grounding section must say where the surface comes from",
  );
  assert.match(
    section,
    /Do not query the network for a library surface/,
    "the grounding section must forbid a live lookup",
  );
  assert.match(
    section,
    /Record the grounding outcome for each item/,
    "the grounding section must still require the role to record what it grounded against",
  );

  // The fallback is named for a dependency the spec could not resolve.
  assert.match(
    section,
    /When the spec marks the dependency unresolved/,
    "the grounding section must name the unresolved case",
  );

  // The grounding still precedes the red-green cycle.
  const groundingAt = body.indexOf("## Library grounding (write_todo workflow)");
  const tddAt = body.indexOf("## TDD rules");
  assert.ok(groundingAt !== -1 && tddAt !== -1);
  assert.ok(groundingAt < tddAt, "the grounding section must precede the TDD cycle");

  // The contradiction trigger survives and names both surfaces.
  assert.match(
    body,
    /Library surface contradiction\.[\s\S]*?the pinned surface and the surface you observed/,
    "the scope-change trigger must name the pinned surface and the observed surface",
  );
});

test("prompt body: implement T12 block lists Library surface contradiction (ticket 01)", () => {
  // The four T12 trigger categories: required system outside spec,
  // dependency violates an ADR, infrastructure unspecified, and library
  // surface contradiction (added in this ticket). The fourth trigger
  // names the contradiction and gives a scope_change_reason template.
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /library surface contradiction/i,
    "l3sf-implement.md Scope change block must mention 'library surface contradiction'",
  );
  assert.match(
    body,
    /<name>@<version>/,
    "l3sf-implement.md Scope change block must include the '<name>@<version>' scope_change_reason template",
  );
});

test("prompt body: implement tool allowlist includes context7_query (flipped NFR-1)", () => {
  // This test was originally a regression pin asserting context7_query was
  // absent from implement's tools (NFR-1). Ticket implement-review-context7-query
  // flips the design: implement now has direct context7 access to ground its
  // API surface against canonical docs, not just consume research's surface hint.
  const schemasSrc = readFileSync(
    join(PROJECT_ROOT, "skills", "l3sf-implement", "schemas.ts"),
    "utf8",
  );
  const allowlistMatch = /RoleTooling[\s\S]*?tools:\s*\[([\s\S]*?)\]/.exec(schemasSrc);
  assert.ok(
    allowlistMatch !== null,
    "skills/l3sf-implement/schemas.ts must declare RoleTooling.tools",
  );
  assert.match(
    allowlistMatch![1]!,
    /"context7_query"/,
    "skills/l3sf-implement/schemas.ts RoleTooling.tools must include 'context7_query' (ticket implement-review-context7-query)",
  );
});

test("prompt body: review tool allowlist includes context7_query (ticket implement-review-context7-query)", () => {
  // Reviewer independently verifies API calls against canonical docs.
  const schemasSrc = readFileSync(
    join(PROJECT_ROOT, "skills", "l3sf-review", "schemas.ts"),
    "utf8",
  );
  const allowlistMatch = /RoleTooling[\s\S]*?tools:\s*\[([\s\S]*?)\]/.exec(schemasSrc);
  assert.ok(
    allowlistMatch !== null,
    "skills/l3sf-review/schemas.ts must declare RoleTooling.tools",
  );
  assert.match(
    allowlistMatch![1]!,
    /"context7_query"/,
    "skills/l3sf-review/schemas.ts RoleTooling.tools must include 'context7_query' (ticket implement-review-context7-query)",
  );
});

test("prompt body: review carries a Library verification (write_todo workflow) section (ticket implement-review-context7-query)", () => {
  // The reviewer enumerates libraries as write_todo items and queries context7
  // to independently verify the implemented API surface against canonical docs.
  const body = readRolePrompt("l3sf-review.md");
  assert.match(
    body,
    /## Library verification \(write_todo workflow\)/,
    "l3sf-review.md must carry a '## Library verification (write_todo workflow)' section",
  );
  const sectionMatch = /## Library verification \(write_todo workflow\)([\s\S]*?)(?=\n## |\n*$)/.exec(body);
  assert.ok(
    sectionMatch !== null,
    "l3sf-review.md Library verification section must have a body",
  );
  assert.match(
    sectionMatch[1]!,
    /write_todo/,
    "l3sf-review.md Library verification section must reference write_todo",
  );
  assert.match(
    sectionMatch[1]!,
    /context7_query/,
    "l3sf-review.md Library verification section must reference context7_query",
  );
});

test("prompt body: research scans package manifests for tech stack discovery (ticket implement-review-context7-query)", () => {
  // Research now scans package.json, tsconfig.json, vitest.config.ts, and
  // .eslintrc* files to populate ## External Dependencies with the full tech stack.
  const body = readRolePrompt("l3sf-research.md");
  assert.match(
    body,
    /package\.json/,
    "l3sf-research.md must reference package.json in manifest scanning",
  );
  assert.match(
    body,
    /tsconfig\.json/,
    "l3sf-research.md must reference tsconfig.json in manifest scanning",
  );
  assert.match(
    body,
    /vitest\.config\.ts/,
    "l3sf-research.md must reference vitest.config.ts in manifest scanning",
  );
  assert.match(
    body,
    /\.eslintrc/,
    "l3sf-research.md must reference .eslintrc* in manifest scanning",
  );
});

test("prompt body: triage forbids hallucinated body_quote (QA 2026-10-07 Bug 01)", () => {
  // Run16 Phase C1 tickets 03/04: Triage Sub-agent invented content that
  // does not exist in the ticket body, causing T03 (duplicate detection)
  // and T03 (already-shipped) to fail silently. The fix adds a required
  // `body_quote` field to the TriageAnalysis schema and an orchestrator
  // guard that validates it is a real substring of the ticket body.
  // F1 (2026-10-10 triage-hallucination fix) tightens the prompt further:
  // a read_file precondition + a write_todo workflow so the agent cannot
  // silently skip the read step that the verbatim-quote rule depends on.
  const body = readRolePrompt("l3sf-triage.md");
  assert.match(
    body,
    /body_quote/i,
    "l3sf-triage.md must require body_quote in triage_analysis",
  );
  assert.match(
    body,
    /verbatim.*ticket body|ticket body.*verbatim/i,
    "l3sf-triage.md must describe body_quote as verbatim text from the ticket body",
  );
  assert.match(
    body,
    /read_file/i,
    "l3sf-triage.md must direct the agent to read_file on the ticket_path",
  );
  assert.match(
    body,
    /write_todo/,
    "l3sf-triage.md must instruct the agent to track its run via write_todo",
  );
  assert.match(
    body,
    /precondition/i,
    "l3sf-triage.md must label read_file as a precondition (not a soft suggestion)",
  );
});

// Ticket 25 — generalize the discipline rules to every L3SF role prompt.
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

test("prompt body: every L3SF role prompt forbids non-produced evidence_refs (ticket 25)", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    assert.match(
      body,
      /Never cite a non-produced artifact as evidence/i,
      `${name} must forbid non-produced evidence_refs (ticket 22 / 25)`,
    );
  }
});

test("prompt body: every L3SF role prompt forbids an empty <role>_analysis (ticket 25)", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const role = name.replace(/^l3sf-/, "").replace(/\.md$/, "");
    const field = ROLE_ANALYSIS_FIELD[role];
    assert.ok(field, `no analysis-field mapping for role ${role}`);
    const body = readRolePrompt(name);
    const re = new RegExp(`Never return an empty \`${field}\``, "i");
    assert.match(body, re, `${name} must forbid an empty ${field} block (ticket 23 / 25)`);
  }
});

test("prompt body: every L3SF role prompt requires artifact_id on output_artifacts (ticket 25)", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    assert.match(
      body,
      /Every `output_artifacts(?:\[\])?` row must carry `artifact_id`/i,
      `${name} must require artifact_id on output_artifacts (ticket 24 / 25)`,
    );
  }
});

// Writing-for-agents pass — the three envelope-wide discipline rules above
// previously shipped as seven hand-phrased copies that drifted per role
// (different ticket citations, different consequences, missing rules). They
// now share one canonical phrasing; role-specific detail lives on adjacent
// delta lines. These constants are the single source of the wording: to
// change a rule, change it here and in all seven prompts, or CI goes red.
const CANONICAL_EVIDENCE_RULE =
  "**Never cite a non-produced artifact as evidence.** `evidence_refs[]` must reference only rows of your own `output_artifacts[]`. The Orchestrator's `allEvidenceResolved` rejects any ref that does not resolve to a produced artifact (tickets 22/25).";
const CANONICAL_EMPTY_ANALYSIS_SUFFIX =
  "The Orchestrator refuses the dispatch on a missing analysis (tickets 23/25).";
const CANONICAL_ARTIFACT_ID_RULE =
  "**Every `output_artifacts[]` row must carry `artifact_id`.** Inline/canonical types state it explicitly; record types (commit/merge-record) auto-derive from `sha` (tickets 24/25).";

test("prompt body: every L3SF role prompt carries the canonical envelope-rules wording verbatim", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const role = name.replace(/^l3sf-/, "").replace(/\.md$/, "");
    const field = ROLE_ANALYSIS_FIELD[role];
    assert.ok(field, `no analysis-field mapping for role ${role}`);
    const body = readRolePrompt(name);
    assert.ok(
      body.includes(CANONICAL_EVIDENCE_RULE),
      `${name} must carry the canonical evidence_refs rule verbatim (single-source ratchet)`,
    );
    assert.ok(
      body.includes(`**Never return an empty \`${field}\`.**`),
      `${name} must open the empty-analysis rule with the canonical '**Never return an empty \`' + field + '\`.' form`,
    );
    assert.ok(
      body.includes(CANONICAL_EMPTY_ANALYSIS_SUFFIX),
      `${name} must carry the canonical empty-analysis consequence verbatim (single-source ratchet)`,
    );
    assert.ok(
      body.includes(CANONICAL_ARTIFACT_ID_RULE),
      `${name} must carry the canonical artifact_id rule verbatim (single-source ratchet)`,
    );
  }
});

// Frontmatter discipline (ticket role-prompt-source-of-truth/01). The runtime
// never parses YAML frontmatter from `lib/engine/langgraph/prompts/l3sf-*.md`
// — only `description:` is meaningful (kept as the one human-oriented key
// so files still self-describe when read in isolation). `mode`, `temperature`,
// and `permission` are dead documentation; the canonical permissions live in
// `lib/engine/harness-permissions.ts`, and temperature is a model/provider
// concern (deferred — see ticket 01's out-of-scope note).

test("prompt frontmatter: every L3SF role prompt carries a non-empty description (ticket 01)", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    // Frontmatter is between the first two `---` fences at the top of the file.
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
    assert.ok(fm !== null && fm[1] !== undefined, `${name} must have a YAML frontmatter block`);
    const match = fm![1]!.match(/^description:\s*(.+?)\s*$/m);
    assert.ok(match !== null, `${name} must declare a 'description:' key in frontmatter`);
    assert.ok(
      match![1]!.trim().length > 0,
      `${name} must have a non-empty 'description:' value`,
    );
  }
});

test("prompt frontmatter: no L3SF role prompt carries a 'temperature:' key (ticket 01)", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
    assert.ok(fm !== null && fm[1] !== undefined, `${name} must have a YAML frontmatter block`);
    assert.ok(
      !/^temperature\s*:/m.test(fm![1]!),
      `${name} frontmatter must not declare 'temperature:' (route/provider concern, not role)`,
    );
  }
});

test("prompt frontmatter: no L3SF role prompt carries a top-level 'mode:' key (ticket 01)", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
    assert.ok(fm !== null && fm[1] !== undefined, `${name} must have a YAML frontmatter block`);
    assert.ok(
      !/^mode\s*:/m.test(fm![1]!),
      `${name} frontmatter must not declare a 'mode:' key (opencode-era carryover; engine does not read it)`,
    );
  }
});

test("prompt frontmatter: no L3SF role prompt declares a 'permission:' block (ticket 01)", () => {
  // Canonical permissions are in `lib/engine/harness-permissions.ts`. The
  // embedded copies in the .md frontmatter drifted silently from that
  // source, so the only safe stance is no copy at all.
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
    assert.ok(fm !== null && fm[1] !== undefined, `${name} must have a YAML frontmatter block`);
    assert.ok(
      !/^permission\s*:/m.test(fm![1]!),
      `${name} frontmatter must not declare a 'permission:' block (canonical: lib/engine/harness-permissions.ts)`,
    );
  }
});

// Body-section discipline (ticket 02). Workflow-role subgraphs read the
// phase-1 user prompt and the phase-2 corrective prompt from named
// sections inside the role-prompt markdown. Asserting section presence
// here pins tickets 03–07 to "add the section" rather than re-implement
// split logic in each subgraph.

test("prompt body: triage/refine/review/verify/research each carry a non-empty '## Phase-1 user prompt' section (ticket 02)", () => {
  const PhaseUserRoles: ReadonlySet<RolePromptName> = new Set([
    "l3sf-triage.md",
    "l3sf-refine.md",
    "l3sf-review.md",
    "l3sf-verify.md",
    "l3sf-research.md",
  ]);
  for (const name of PhaseUserRoles) {
    const body = readRolePrompt(name);
    const sections = parseRolePromptSections(stripFrontmatter(body));
    assert.ok(
      sections.user !== undefined && sections.user.trim().length > 0,
      `${name} must declare a '## Phase-1 user prompt' section with body content (tickets 03–05)`,
    );
  }
});

// Ticket 05 introduced the single allowed placeholder `{{SPEC_PATH}}`
// in `l3sf-refine.md` so the subgraph can interpolate the feature-scoped
// spec path at runtime. The audit lists the allowlist explicitly to
// catch drift between a role prompt's `{{…}}` use and the renderer's
// substitutions. Future migrations that introduce a new placeholder
// MUST add it here AND teach the renderer in
// `lib/engine/langgraph/subgraphs/<role>.ts`.
//
// Ticket 07 added three placeholders for the orchestrator-decide
// body_quote corrective prompt (`corrective-triage-body-quote.md`).
// The renderer is `lib/orchestrator-decide.ts` (one-time module-load
// read, in-place substitution at the corrective-retry boundary).
const ALLOWED_PLACEHOLDERS: ReadonlySet<string> = new Set([
  "{{SPEC_PATH}}",
  "{{TICKET_PATH}}",
  "{{BODY_INLINE}}",
  "{{PREVIOUS_QUOTE_LENGTH}}",
]);

test("prompt body: every '{{…}}' placeholder in a role prompt is in the allowlist (ticket 05)", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    const body_ = stripFrontmatter(body);
    const found = body_.match(/\{\{[A-Z_]+\}\}/g) ?? [];
    for (const placeholder of found) {
      assert.ok(
        ALLOWED_PLACEHOLDERS.has(placeholder),
        `${name} contains ${placeholder} which is not in the placeholder allowlist ${[...ALLOWED_PLACEHOLDERS].join(", ")}`,
      );
    }
  }
});

// Ticket 07 — corrective prompt files under
// `lib/engine/langgraph/prompts/corrective-*.md` carry their own
// placeholders the orchestrator-decide renderer substitutes. Their
// allowlist membership is the same audit (they're a sibling category
// of role prompts in the same directory). The renderer must substitute
// every placeholder the .md declares; missing substitutions would
// leak `{{…}}` tokens to the model, which would then echo them.
test("prompt body: every '{{…}}' placeholder in a corrective prompt file is in the allowlist (ticket 07)", () => {
  const correctiveDir = join(PROJECT_ROOT, "lib", "engine", "langgraph", "prompts");
  const entries = readdirSync(correctiveDir);
  for (const entry of entries) {
    if (!entry.startsWith("corrective-") || !entry.endsWith(".md")) continue;
    const full = join(correctiveDir, entry);
    const file = readFileSync(full, "utf8");
    const found = file.match(/\{\{[A-Z_]+\}\}/g) ?? [];
    for (const placeholder of found) {
      assert.ok(
        ALLOWED_PLACEHOLDERS.has(placeholder),
        `${entry} contains ${placeholder} which is not in the placeholder allowlist ${[...ALLOWED_PLACEHOLDERS].join(", ")}`,
      );
    }
  }
});

// QA r3 F3: the audit `reason` from the r3 sweep carried
// "Off-engine: research phase skipped, absence marker
// context7=0, web_search=0, anchors=0 applied" on an in-engine run.
// The off-engine phrase was visible in the in-engine "Preconditions"
// section of l3sf-refine.md, so the model echoed it. The prompt now
// fences the off-engine behavior under "Standalone contract" and
// explicitly tells the in-engine branch not to echo the off-engine
// text in the `reason` field, the spec frontmatter, or the audit.
test("prompt body: refine keeps the off-engine absence marker out of the in-engine path", () => {
  const body = readRolePrompt("l3sf-refine.md");
  const sections = parseRolePromptSections(body);
  // The r3 model echoed the off-engine phrase because the in-engine
  // "Preconditions" section asserted the spec "carries the explicit
  // absence marker ... if forced into existence" — the model lifted
  // that whole sentence into the `reason` field. The in-engine system
  // slot must not contain that descriptive language. The marker name
  // itself may still appear in a "do not echo" instruction; the r3
  // symptom was the assertion that the marker was applied, not the
  // mention of the marker.
  assert.doesNotMatch(
    sections.system,
    /carries the explicit absence marker|spec carries .*absence marker/i,
    "l3sf-refine.md Preconditions must not assert that the spec carries the off-engine absence marker — the model echoed that sentence in the r3 in-engine audit reason",
  );
  assert.doesNotMatch(
    sections.system,
    /absence marker .* (?:applied|forced into existence|skipped)/i,
    "l3sf-refine.md Preconditions must not narrate the off-engine state being applied — that is what the r3 model lifted",
  );
  // And the in-engine section must tell the model not to echo off-engine text.
  assert.match(
    sections.system,
    /Do not echo off-engine phrasing|Do not echo "research phase skipped"|Do not echo .*absence marker|does \*\*not\*\* apply to your run/i,
    "l3sf-refine.md Preconditions must explicitly tell the in-engine branch not to echo off-engine text in the `reason`",
  );
  // The off-engine "Standalone contract" section keeps the marker —
  // that is its only home now.
  const full = readFileSync(
    new URL(
      "../lib/engine/langgraph/prompts/l3sf-refine.md",
      import.meta.url,
    ),
    "utf8",
  );
  const standaloneIdx = full.indexOf("## Standalone contract");
  assert.ok(standaloneIdx > 0, "l3sf-refine.md must keep the Standalone contract section");
  const standaloneSection = full.slice(standaloneIdx);
  assert.match(
    standaloneSection,
    /context7=0, web_search=0, anchors=N/,
    "the off-engine absence marker must remain in the Standalone contract section",
  );
});

// Writing-for-agents pass (9a02398, a30e7c0) — regression pin for two
// prompt-discipline failures that the existing ticket-25 tests do not
// catch:
//   1. The bound tool names a prompt names must equal the names
//      `skills/l3sf-<role>/schemas.ts` declares under `RoleTooling.tools`.
//      Pre-pass: l3sf-verify.md / l3sf-refine.md listed generic names
//      (`read`, `glob`, `grep`, `bash`) the agent could not call.
//   2. Every backtick-quoted term a prompt lists after `## Reference`
//      → `GLOSSARY.md — ...` must exist as a `**Term**:` heading in
//      GLOSSARY.md. Pre-pass: prompts cited concepts that were never
//      defined (L3SF agent brief, RefineAnalysis, Spec metadata,
//      Merge role / Merge record, Review Sub-agent, Sub-agent, etc.).
//
// These two checks turn the writing-for-agents pass's manual round of
// grepping into a one-way ratchet. Future drift trips CI before it
// ships, not at run time.

function readRoleTooling(role: string): readonly string[] {
  // Roles without a per-role schemas.ts file (or with an empty
  // RoleTooling.tools array — l3sf-merge, l3sf-ci) return [] and the
  // tool-allowlist test treats them as a skip.
  const schemasPath = join(PROJECT_ROOT, "skills", `l3sf-${role}`, "schemas.ts");
  if (!existsSync(schemasPath)) return [];
  const src = readFileSync(schemasPath, "utf8");
  const m = /RoleTooling[\s\S]*?tools:\s*\[([\s\S]*?)\]/.exec(src);
  if (m === null) return [];
  const block = m[1]!;
  return Array.from(block.matchAll(/"([a-z_]+)"/g)).map((hit) => hit[1]!);
}

test("prompt body: every L3SF role prompt names each bound tool from RoleTooling.tools", () => {
  for (const name of L3SF_ROLE_PROMPTS) {
    const role = name.replace(/^l3sf-/, "").replace(/\.md$/, "");
    const tools = readRoleTooling(role);
    if (tools.length === 0) continue; // l3sf-merge / l3sf-ci — no bound tools.
    const body = readRolePrompt(name);
    for (const tool of tools) {
      // `\b` is anchored on `\w` boundaries; `read_file` therefore does
      // not match inside `read_fileline` (no boundary between the two
      // word chars `_` and `l`), and matches standalone `read_file`
      // surrounded by non-word chars.
      const re = new RegExp(`\\b${tool}\\b`);
      assert.ok(
        re.test(body),
        `${name} must name its bound tool \`${tool}\` from skills/l3sf-${role}/schemas.ts RoleTooling.tools ` +
          `[${tools.join(", ")}] — the agent cannot call a tool the prompt never names`,
      );
    }
  }
});

test("prompt body: every GLOSSARY.md term a role prompt cites resolves to a GLOSSARY.md heading", () => {
  const glossaryBody = readFileSync(join(PROJECT_ROOT, "GLOSSARY.md"), "utf8");
  const headingSet = new Set<string>();
  for (const m of glossaryBody.matchAll(/^\*\*([^*]+)\*\*:/gm)) {
    headingSet.add(m[1]!.trim());
  }
  // The GLOSSARY.md heading set is the canonical vocabulary. Anything a
  // role prompt cites there must be in this set; otherwise the prompt
  // promises a definition the glossary does not actually carry, which
  // is the failure mode the writing-for-agents pass caught across six
  // prompts at once.
  for (const name of L3SF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    // Pull only the content under `## Reference` (a single H2 section).
    const refMatch = /## Reference\b([\s\S]*?)(?=\n## |\n*$)/.exec(body);
    if (refMatch === null) continue;
    const refSection = refMatch[1]!;
    // Collect the GLOSSARY.md reference line(s) and parse out every
    // backtick-quoted term. Filter out file paths, the GLOSSARY.md
    // label itself, and prose fragments like "(the other terms ...)".
    const glossaryLines = refSection
      .split("\n")
      .filter((line) => line.includes("`GLOSSARY.md`"));
    const citedTerms = new Set<string>();
    for (const line of glossaryLines) {
      for (const tm of line.matchAll(/`([^`]+)`/g)) {
        const term = tm[1]!.trim();
        if (term === "GLOSSARY.md") continue;
        if (term.includes("/")) continue; // file paths like `lib/foo.ts`
        if (term.endsWith(".md") || term.endsWith(".ts")) continue;
        citedTerms.add(term);
      }
    }
    for (const term of citedTerms) {
      assert.ok(
        headingSet.has(term),
        `${name} cites glossary term \`${term}\` that does not exist as a heading in GLOSSARY.md. ` +
          `Either add the entry to GLOSSARY.md (with definition + _Avoid_ clause) or drop the cite from the prompt.`,
      );
    }
  }
});

// Ticket `implement-envelope-emit-discipline/01` (sweep
// qa-e2e-quick-2026-10-19-rerun, bug 08): four consecutive implement
// dispatches completed grounding, then voluntarily emitted an "honest
// no-changes" envelope instead of writing the failing test, quoting the
// prompt's own no-changes rule as the justification. The prompt must define
// the term: no-changes means the ticket's goal is already satisfied by
// existing code (or a reproducible blocker stopped the ladder inside this
// dispatch) — finishing grounding without writing the plan's failing test
// is not a no-changes condition.
test("prompt body: implement defines honest no-changes as code-already-covered, not work-not-yet-done (implement-envelope-emit-discipline/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /no-changes answer[\s\S]{0,300}already satisfi/i,
    "l3sf-implement.md must define the honest no-changes answer as goal already satisfied by existing code",
  );
  assert.match(
    body,
    /grounding[\s\S]{0,300}not.{0,60}no-changes condition/i,
    "l3sf-implement.md must say finishing grounding alone is not a no-changes condition",
  );
  assert.match(
    body,
    /continue the Per-call directive[\s\S]{0,120}same run/,
    "l3sf-implement.md must direct the agent to continue the Per-call directive in the same run after grounding",
  );
});

// Ticket `implement-audit-recall-freshness/01` (sweep
// qa-e2e-quick-2026-10-19-rerun, bug 06): the implement sub-graph reads the
// ticket's `## Audit` tail as context. Models using it re-quoted a prior
// dispatch's confabulated scope_change verbatim in a fresh envelope, and
// re-proposed a blocker (module type) that the same dispatch had already
// verified was resolved mid-loop. Landed work gets thrown away at envelope
// composition. The prompt must mark prior-dispatch audit events as history
// and require envelope claims to be re-verified against the current tree
// and this dispatch's own transcript.
test("prompt body: implement treats prior-dispatch audit as history and re-verifies claims (implement-audit-recall-freshness/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /prior dispatches.{0,120}as history, not current state/i,
    "l3sf-implement.md must mark prior-dispatch findings as history, not current state",
  );
  assert.match(
    body,
    /re-verify every claimed blocker or scope_change reason against the current tree[\s\S]{0,200}own tool transcript/,
    "l3sf-implement.md must require re-verifying envelope claims against the current tree and the dispatch's own transcript",
  );
  assert.match(
    body,
    /no longer reproduces[\s\S]{0,120}does not justify stopping/,
    "l3sf-implement.md must say a stale blocker that no longer reproduces does not justify stopping",
  );
  assert.match(
    body,
    /`spec_version` and `Resolved Libraries:` pins stay binding/,
    "l3sf-implement.md must keep the audit version pins binding despite the history rule",
  );
});
// Ticket `implement-t11-envelope-invariants/01` (sweep
// qa-e2e-quick-2026-10-19-rerun, ticket 03): the ImplementAnalysisSchema
// refine requires `scope_change: false` to pair with a null
// `scope_change_reason`, and the prompt never said so — the model emitted
// `""`, the one schema violation in an otherwise complete envelope, and the
// dispatch refused with ENVELOPE_PARSE_FAILED while the implementation sat
// committed and the suite green. The same sweep showed the ticket
// accumulating three implementation commits across re-dispatches: the
// one-commit rule read "per dispatch" instead of per ticket.
test("prompt body: implement pins scope_change_reason null on T11 (implement-t11-envelope-invariants/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /A commit landed\*\*\s*\(T11\): `scope_change: false`, `commit_sha` is the SHA, `scope_change_reason: null`, `incomplete_reason: null`/,
    "l3sf-implement.md must pin scope_change false, scope_change_reason null, and incomplete_reason null on a commit-bearing T11 envelope",
  );
  assert.match(
    body,
    /an empty string is not `null`/,
    "l3sf-implement.md must say an empty string is not null for scope_change_reason",
  );
});

test("prompt body: implement's one-commit rule is per ticket, not per dispatch (implement-t11-envelope-invariants/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /ticket's implementation lands in exactly one commit/i,
    "l3sf-implement.md must state the one-commit rule as per ticket",
  );
  assert.match(
    body,
    /amends that commit[\s\S]{0,60}rather than adding another/i,
    "l3sf-implement.md must tell a re-dispatch to amend the existing commit",
  );
});

// Ticket `review-verify-hash-step-sink/01` (sweep
// qa-e2e-quick-2026-10-19-rerun, ticket 03): the verify agent exercised
// every criterion ("All 10 tests pass") and then burned the rest of its
// step budget trying to compute a lockfile `sha256sum` no wired tool can
// produce — the final envelope then claimed `passed` with a criterion not
// marked passed and the orchestrator refused it. The review agent hit the
// same wall with `content_sha256`. An un-computable hash must be a `null`
// case, and the role must not spend steps on it.
test("prompt body: verify records an un-computable lock hash as null (review-verify-hash-step-sink/01)", () => {
  const body = readRolePrompt("l3sf-verify.md");
  assert.match(
    body,
    /dependency_lock_hash[\s\S]{0,300}cannot compute it[\s\S]{0,120}null/i,
    "l3sf-verify.md must say an un-computable lock hash is a null case",
  );
  assert.match(
    body,
    /not a step to spend on/i,
    "l3sf-verify.md must tell the role not to spend steps on the hash",
  );
  // The output-contract example must not present the hash as a mandatory
  // literal — examples are what the role imitates.
  assert.match(
    body,
    /"dependency_lock_hash": null/,
    "l3sf-verify.md's example must show the nullable lock hash",
  );
  assert.doesNotMatch(
    body,
    /"content_sha256": "<sha256/,
    "l3sf-verify.md's example must not present the write-up hash as a mandatory literal",
  );
});

test("prompt body: review records an un-computable content hash as unavailable (review-verify-hash-step-sink/01)", () => {
  const body = readRolePrompt("l3sf-review.md");
  assert.match(
    body,
    /omit `content_sha256`[\s\S]{0,160}cannot be computed/i,
    "l3sf-review.md must say an un-computable content hash is omitted from the artifact",
  );
  assert.match(
    body,
    /not worth steps/i,
    "l3sf-review.md must tell the role not to spend steps on the hash",
  );
  // `content_sha256: null` is rejected by the artifact schema, so the
  // example must show the inline-content shape instead.
  assert.doesNotMatch(
    body,
    /"content_sha256": "<sha256/,
    "l3sf-review.md's example must not present the digest as a mandatory literal",
  );
  assert.match(
    body,
    /"content": "<the review report text>"/,
    "l3sf-review.md's example must show the inline-content artifact shape",
  );
});

// Ticket `implement-grounding-node-modules-path/01` (sweep
// qa-e2e-quick-2026-10-20-ling, ticket 04 implement dispatch): the dispatch
// burned all 40 steps hunting for the installed package types and never
// wrote code. `LocalWorkspace.listFiles` skips `node_modules`, and
// `search_files` / `search_content` are built on it — so the grounding
// fallback is unsatisfiable through search. The prompt must name the paths.
test("prompt body: implement's node_modules grounding fallback names the paths (implement-grounding-node-modules-path/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  // Scope the assertions to the grounding section: the rule lives in step 3
  // and must not be restated elsewhere.
  const grounding = body.match(
    /## Library grounding \(write_todo workflow\)([\s\S]*?)(?=\n## |$)/,
  );
  assert.ok(grounding, "l3sf-implement.md must keep a Library grounding section");
  const section = grounding[1] ?? "";
  assert.match(
    section,
    /Read those files by explicit path/i,
    "the grounding fallback must tell the role to read package files by explicit path",
  );
  assert.match(
    section,
    /node_modules\/<name>\/package\.json[\s\S]{0,300}(types|typings)/i,
    "the grounding fallback must name package.json and its types pointer",
  );
  assert.match(
    section,
    /node_modules\/@types\/<name>\//,
    "the grounding fallback must cover the no-bundled-types case (@types)",
  );
  assert.match(
    section,
    /\.d\.cts/,
    "the grounding fallback must note that the declaration file may be .d.cts",
  );
});

// Ticket `implement-no-commit-envelope-pairing/01` (sweep
// qa-e2e-quick-2026-10-20-ling, ticket 04): two implement dispatches ran
// out of budget without landing a commit and each emitted
// `scope_change: false` with a null `commit_sha` — a combination the schema
// forbids, because `scope_change: false` asserts a landed commit. The model
// had no legal way to say "no commit landed", so it guessed the nearest
// field combination and the parse refused.
test("prompt body: implement ties scope_change false to a landed commit (implement-no-commit-envelope-pairing/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /A commit landed\*\*\s*\(T11\)[\s\S]{0,200}scope_change: false/,
    "l3sf-implement.md must say a landed commit is scope_change false with a commit SHA",
  );
  assert.match(
    body,
    /An incomplete dispatch\*\* \(T12\): `scope_change: false`, `commit_sha: null`, `scope_change_reason: null`, `incomplete_reason` names why the dispatch could not finish/,
    "l3sf-implement.md must route a commit-less dispatch that could not finish to the incomplete state",
  );
  assert.match(
    body,
    /hard stop inside this dispatch \(an exhausted tool-loop budget, a tool that cannot run here\) prevented the commit/,
    "l3sf-implement.md must sanction the budget-stop case as the incomplete state",
  );
  assert.match(
    body,
    /hard stop inside this dispatch[\s\S]{0,400}re-dispatch \(`iterate`\)/,
    "l3sf-implement.md must name the human remedy for a budget stop",
  );
});

// Ticket `t11-commit-completeness/01` (sweep qa-e2e-quick-2026-10-20-ling,
// ticket 04): the implement dispatch committed only `src/server.ts` and left
// the ticket's own `tests/server.test.ts` untracked, so the verify step's
// "17/17 green against commit 4c51018" counted 7 cases the pinned commit did
// not contain. The prompt must say the commit carries every file the
// implementation needs, and that `paths:` scoping excludes only files the
// dispatch did not write.
test("prompt body: implement says the commit carries the implementation (t11-commit-completeness/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /The commit carries every file the implementation needs, tests included/,
    "l3sf-implement.md must say the commit carries the whole implementation, tests included",
  );
  assert.match(
    body,
    /Pass `paths: \[\.\.\.\]` to scope staging to the files the commit must carry/,
    "l3sf-implement.md must scope create_commit staging to the files the commit must carry",
  );
  assert.match(
    body,
    /exclude the noise this dispatch did not write/,
    "l3sf-implement.md must say the staging scope excludes the noise the dispatch did not write",
  );
});

// Ticket `verify-audit-evidence-ids/01` (sweep qa-e2e-quick-2026-10-20-ling,
// round 3, ticket 05): the verify envelope cited an artifact id it had not
// produced — one inherited from the ticket's audit rows — and the dispatch
// was refused on stale evidence. The Inputs section must tell the role that
// the audit's ids are history, not its own evidence.
test("prompt body: verify names the audit's artifact ids as history, not its own evidence (verify-audit-evidence-ids/01)", () => {
  const body = readRolePrompt("l3sf-verify.md");
  // Scope the assertions to the Inputs section: the clause lives there and
  // must not be restated elsewhere.
  const inputs = body.match(
    /## Inputs you will receive([\s\S]*?)(?=\n## |$)/,
  );
  assert.ok(inputs, "l3sf-verify.md must keep an Inputs section");
  const section = inputs[1] ?? "";
  assert.match(
    section,
    /earlier dispatches' artifact ids[\s\S]{0,200}history, not evidence you produced/,
    "l3sf-verify.md must tell the role the audit's artifact ids belong to earlier dispatches",
  );
  assert.match(
    section,
    /cite only the artifacts this dispatch produces \(Hard rules\)/,
    "l3sf-verify.md must point the role at the evidence rule instead of restating it",
  );
  // The role's own canonical artifact id must not be listed as inherited
  // history: the verify subgraph produces `verification-report` itself.
  assert.doesNotMatch(
    section,
    /`verification-report`/,
    "l3sf-verify.md must not list the role's own artifact id as inherited history",
  );
});

// Ticket `implement-no-destructive-overwrite/01` (sweep
// qa-e2e-quick-2026-10-20-ling, round 3, ticket 06): the implement
// dispatch rewrote whole files instead of editing them and destroyed the
// merged work of tickets 03/04/05 (the CLI subcommands, the HTTP routes,
// the static mounts, and the AC-1..AC-12 tests). The Per-call directive must
// name the tool choice and its cost.
test("prompt body: implement edits existing files instead of overwriting them (implement-no-destructive-overwrite/01)", () => {
  const body = readRolePrompt("l3sf-implement.md");
  const perCall = body.match(/## Per-call directive([\s\S]*?)(?=\n## |$)/);
  assert.ok(perCall, "l3sf-implement.md must keep a Per-call directive section");
  const section = perCall[1] ?? "";
  assert.match(
    section,
    /`write_file` — create a file with UTF-8 content/,
    "l3sf-implement.md must scope write_file to creating a file",
  );
  assert.match(
    section,
    /a whole-file overwrite of a file that already exists destroys the merged work of earlier tickets/,
    "l3sf-implement.md must name the cost of overwriting an existing file",
  );
  assert.match(
    section,
    /`apply_patch` \(existing files\) or `write_file` \(new files\)/,
    "l3sf-implement.md must pair apply_patch with existing files and write_file with new files",
  );
  // The tool description the model reads at dispatch time must not sanction
  // the overwrite either — it is the channel that produced the destruction.
  const toolDescription = readToolDescription("write_file");
  assert.match(
    toolDescription,
    /a whole-file overwrite of an existing file destroys the merged work of earlier tickets/,
    "the write_file tool description must name the cost of overwriting an existing file",
  );
});

// Ticket `implement-tool-surface/08` — the implement role's per-call
// directive names the tools the role actually has.
//
// The directive is the part of the prompt the model follows step by step,
// and it was never updated when the tool surface changed. It still said
// "There is no `edit` or `edit_file` tool" after `edit_file` was added,
// and it named only `run_tests` and `run_typecheck` for running anything —
// so a model following it wrote a script and reached for `run_tests`, which
// cannot run one. Forty consecutive `write_file` steps was the result.

test("prompt body: the implement directive names only tools the role has", () => {
  const body = readRolePrompt("l3sf-implement.md");

  // The allowlist line: every backticked tool name in it.
  const allowlistMatch = /Tool allowlist[\s\S]*?Everything else is denied/.exec(body);
  assert.ok(allowlistMatch !== null, "the allowlist line must be present");
  const allowlist = allowlistMatch![0];
  const allowed = new Set(
    [...allowlist.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!),
  );
  assert.ok(allowed.has("read_file"), "the allowlist must name read_file");

  // The per-call directive: the tools it tells the model to call.
  // `## Per-call directive` is the last section in the file now that the
  // orphaned corrective block is gone, so the lookahead has to accept EOF.
  const directiveMatch = /## Per-call directive([\s\S]*?)(?=\n## |$)/.exec(body);
  assert.ok(directiveMatch !== null, "the per-call directive must be present");
  const directive = directiveMatch![1]!;

  // Every tool the directive names as a STEP is in the allowlist. Only the
  // numbered step lines count: the prose also names `tsc` and
  // `package.json` as things to look for, and those are not tools.
  const named = new Set(
    [...directive.matchAll(/^\d+\.\s+`([a-z_]+)`/gm)].map((m) => m[1]!),
  );
  assert.ok(named.size > 0, "the directive must name tools as steps");
  for (const tool of named) {
    assert.ok(
      allowed.has(tool),
      `the directive names \`${tool}\`, which the allowlist does not`,
    );
  }

  // The directive must not deny a tool the allowlist grants.
  assert.doesNotMatch(
    directive,
    /There is no `edit` or `edit_file` tool/,
    "the directive must not deny a tool the role has",
  );
});

test("prompt body: the implement directive tells the role to use run_command", () => {
  const body = readRolePrompt("l3sf-implement.md");
  // `## Per-call directive` is the last section in the file now that the
  // orphaned corrective block is gone, so the lookahead has to accept EOF.
  const directiveMatch = /## Per-call directive([\s\S]*?)(?=\n## |$)/.exec(body);
  assert.ok(directiveMatch !== null);
  const directive = directiveMatch![1]!;
  assert.match(
    directive,
    /`run_command`/,
    "the directive must name run_command, or a model following it writes a script it cannot run",
  );
  assert.match(
    directive,
    /splits its command on whitespace/,
    "the directive must say why run_command and not run_tests",
  );
});

test("prompt body: the implement directive says run_command is not a shell", () => {
  // Ticket `implement-tool-surface/09`. The directive fix worked — the model
  // reached for `run_command` — and then it wrote a pipe, which L3SF's
  // argv-based runner passes through as an ordinary argument. The model
  // stopped after three steps and reported the work as done.
  const body = readRolePrompt("l3sf-implement.md");
  // `## Per-call directive` is the last section in the file now that the
  // orphaned corrective block is gone, so the lookahead has to accept EOF.
  const directiveMatch = /## Per-call directive([\s\S]*?)(?=\n## |$)/.exec(body);
  assert.ok(directiveMatch !== null);
  const directive = directiveMatch![1]!;
  assert.match(
    directive,
    /There is no shell/,
    "the directive must say run_command is not a shell",
  );
  assert.match(
    directive,
    /pipe/,
    "the directive must name the shell syntax run_command does not interpret",
  );
  assert.match(
    directive,
    /separate `run_command` calls rather than chaining/,
    "the directive must say to run separate commands in separate calls",
  );
});

test("prompt body: the implement envelope rules carry the commit artifact row", () => {
  // Ticket `implement-commit-artifact-declaration/01`. One run in six
  // landed a green commit and was refused: "transition T11 requires an
  // output artifact of type [commit] but none was produced". The prompt
  // mentioned `output_artifacts.type: "commit"` in a parenthetical and
  // never showed the row's shape, so the model sometimes produced a row
  // the engine could not join to the SHA.
  const body = readRolePrompt("l3sf-implement.md");
  const rulesMatch = /## Envelope rules([\s\S]*?)(?=\n## )/.exec(body);
  assert.ok(rulesMatch !== null, "the implement prompt must have an Envelope rules section");
  const rules = rulesMatch![1]!;

  assert.match(
    rules,
    /`output_artifacts\[\]` carries the commit/i,
    "the envelope rules must require the commit row",
  );
  assert.match(
    rules,
    /\{\s*"type"\s*:\s*"commit"\s*,\s*"sha"\s*:\s*"<the sha create_commit returned>"\s*\}/,
    "the envelope rules must show the literal row the engine accepts",
  );
  assert.match(
    rules,
    /requires an output artifact of type \[commit\]/,
    "the envelope rules must say what the refusal looks like",
  );
});

test("prompt body: the implement step 6 names the commit artifact row", () => {
  const body = readRolePrompt("l3sf-implement.md");
  const step6 = /^6\. \*\*Emit the envelope\.\*\*.*$/m.exec(body);
  assert.ok(step6 !== null, "the implement prompt must have a step 6");
  const text = step6![0]!;
  assert.match(
    text,
    /`output_artifacts\[\]` must carry the commit/i,
    "step 6 must state the requirement as an instruction",
  );
  assert.match(
    text,
    /\{\s*"type"\s*:\s*"commit"\s*,\s*"sha"\s*:/,
    "step 6 must show the literal row",
  );
});

test("prompt body: the implement hard rules forbid leaving the commit out", () => {
  const body = readRolePrompt("l3sf-implement.md");
  assert.match(
    body,
    /Never leave the commit out of `output_artifacts\[\]`/i,
    "the hard rules must forbid an undeclared commit",
  );
});

test("prompt body: the commit artifact row is stated in ONE place, not three", () => {
  // The ticket says the row's shape is stated once. Three statements of
  // the same rule in three registers is how they drift apart.
  const body = readRolePrompt("l3sf-implement.md");
  const occurrences = body.match(/\{"type"\s*:\s*"commit"\s*,\s*"sha"/g) ?? [];
  assert.equal(
    occurrences.length,
    2,
    `the commit row's shape is stated ${occurrences.length} times; it should be stated twice (the envelope rules and step 6) and nowhere else`,
  );
});

test("prompt body: the refine prompt carries the researched surface verbatim", () => {
  // The corridor run of 2026-10-22: the spec's `## External Dependencies`
  // paraphrased the researched surface and renamed a symbol in the
  // paraphrase (`z.$ZodError` for `z.core.$ZodError`), and the implement
  // role stopped at T12 with a library surface contradiction.
  //
  // The two role prompts must say the same thing: the refine prompt
  // produces the excerpt, and the implement prompt grounds against it.
  const refine = readRolePrompt("l3sf-refine.md");
  assert.match(
    refine,
    /`surface` field VERBATIM/,
    "the refine prompt must say the surface is carried verbatim",
  );
  assert.match(
    refine,
    /do not re-name a symbol in it/i,
    "the refine prompt must say a renamed symbol is the failure mode",
  );

  const implement = readRolePrompt("l3sf-implement.md");
  assert.match(
    implement,
    /canonical documentation excerpt the research phase fetched VERBATIM/,
    "the implement prompt must say the excerpt it grounds against is verbatim",
  );
});

test("prompt body: the verify prompt names run_command for the environment", () => {
  // The corridor run of 2026-10-22: the verify role's envelope requires a
  // non-empty `operating_system` and a `runtime_versions` map, and the
  // prompt names `uname -s` and `node --version` — but the role had no tool
  // that runs a command, and `run_tests` is restricted to test runners.
  const verify = readRolePrompt("l3sf-verify.md");
  assert.match(
    verify,
    /Use `run_command` for the environment commands/,
    "the verify prompt must name the tool that can answer the environment",
  );
  assert.match(
    verify,
    /`run_tests` is restricted to test runners/,
    "the verify prompt must say why run_tests cannot answer the environment",
  );
});

// Ticket `corridor-2026-10-22/22`: the prompt prescribed `uname -s`,
// `sha256sum` and `node --version` as commands, none of which `run_command`
// accepts, and omitted `run_command` from its own allowlist line. Verify
// passed the whole command line as the binary and was refused three times.
test("prompt body: the verify prompt's environment commands are allowlisted binaries", () => {
  const verify = readRolePrompt("l3sf-verify.md");
  assert.match(
    verify,
    /`read_file`, `search_files`, `search_content`, `run_tests`, `run_typecheck`, `run_command`/,
    "the verify prompt's tool allowlist must list run_command",
  );
  assert.match(
    verify,
    /one binary name/i,
    "the verify prompt must say `command` is one binary name",
  );
  assert.match(
    verify,
    /"command":"node","args":\["--version"\]/,
    "the verify prompt must show the command + args shape",
  );
  assert.doesNotMatch(
    verify,
    /`uname -s`|`sha256sum` of the project lockfile/,
    "the verify prompt must not prescribe binaries the allowlist refuses",
  );
  assert.doesNotMatch(
    verify,
    /no hashing tool is wired/i,
    "the verify prompt must not claim a hashing tool is unavailable — python3 is wired",
  );
});

test("prompt body: the refine prompt requires a criterion for every requirement", () => {
  // The 2026-10-20 sweep's ticket 05 (FR-3, static assets) shipped with an
  // empty checklist — the spec had no criterion for that requirement — and
  // the verify role invented a criterion id to verify against. The spec's
  // two sections are two views of one contract.
  const refine = readRolePrompt("l3sf-refine.md");
  assert.match(
    refine,
    /Every functional requirement has at least one acceptance criterion/i,
    "the refine prompt must require a criterion for every requirement",
  );
});

test("prompt body: the refine prompt requires the criterion under that requirement's own subsection", () => {
  // ADR-0031: a requirement's criterion lives under that requirement's own
  // `### ` subsection, so the ticket producer can cut one ticket per group.
  const refine = readRolePrompt("l3sf-refine.md");
  assert.match(
    refine,
    /at least one acceptance criterion under its own subsection/i,
    "the refine prompt must place a requirement's criterion under its own subsection",
  );
  assert.match(
    refine,
    /one `### ` subsection per (functional )?requirement/i,
    "the refine prompt must state that the criteria section holds one subsection per requirement",
  );
  assert.match(
    refine,
    /headed by (that|the) requirement'?s id/i,
    "the refine prompt must state that the subsection is headed by the requirement's id",
  );
});

test("prompt body: the verify prompt forbids inventing a criterion", () => {
  // The 2026-10-20 sweep's ticket 05 (FR-3, static assets) had no
  // criterion in the spec, and the verify role recorded a criterion id
  // ("FR-3") that appears nowhere in the spec, so the verification record
  // could not be joined back to the contract it verified.
  const verify = readRolePrompt("l3sf-verify.md");
  assert.match(
    verify,
    /Never invent a criterion/i,
    "the verify prompt must forbid inventing a criterion id",
  );
  assert.match(
    verify,
    /a gap in the SPEC, not a criterion for you to write/i,
    "the verify prompt must say where a missing criterion belongs",
  );
});

test("prompt body: the refine prompt's dependency example parses as the reader reads it", () => {
  // Ticket `corridor-2026-10-22/15`: the refine prompt prescribed
  // `- <name>@<version> (<context7_id>) — <surface>` and called it "the exact
  // shape the Orchestrator's resolved-library reader parses". Run 4's fresh
  // spec carried five such rows and `parseResolvedDependencies` returned 0,
  // so the durable dependency artifact (ADR-0017) was never exercised
  // on-engine: no `**Resolved Libraries:**` preamble, and an implement
  // dispatch that read `node_modules` instead of the pinned surface.
  //
  // The prompt's example is displayed inside numbered item 4, so every line
  // carries that list indent. The spec writes the bullet at column 0, so the
  // test strips the indent before parsing — and the prompt says column 0.
  const refine = readRolePrompt("l3sf-refine.md");
  const example =
    /^[ \t]*```\n([ \t]*-[^\n]*\n(?:[ \t]*(?:surface|source):[^\n]*\n)+)[ \t]*```$/mu.exec(
      refine,
    );
  assert.ok(example !== null, "the refine prompt must carry a literal dependency example");
  const dedented = example[1]!
    .split("\n")
    .map((line) => line.replace(/^ {0,3}/u, ""))
    .join("\n");
  const parsed = parseResolvedDependencies(dedented);
  assert.equal(parsed.length, 1, "the prompt's example must parse as exactly one dependency");
  assert.equal(parsed[0]!.name, "express");
  assert.ok(parsed[0]!.surface !== null, "the example must carry the surface on a sub-line");
  assert.ok(parsed[0]!.source_url !== null, "the example must carry the source URL");
  assert.doesNotMatch(
    refine,
    /\(<context7_id>\) — <surface>/,
    "the prompt must not prescribe the inline surface the reader cannot parse",
  );
});

test("prompt body: the research prompt lets a repo with no ADRs answer honestly", () => {
  // Ticket `corridor-2026-10-22/16`: the prompt claimed "Every ticket has at
  // least one applicable ADR". On the greenfield corridor target that is
  // false, the model wrote `"adr_id": "none"`, `AdrComplianceSchema` requires
  // /^ADR-\d{4}$/, and research has no corrective round — one made-up id
  // killed the whole refine dispatch. The schema already accepts an empty
  // array; the prompt has to say so.
  const research = readRolePrompt("l3sf-research.md");
  assert.doesNotMatch(
    research,
    /Every ticket has at least one applicable ADR/,
    "the research prompt must not claim every ticket has an applicable ADR",
  );
  assert.match(
    research,
    /emit `adr_compliance: \[\]`/,
    "the research prompt must name the empty array for a repo with no ADRs",
  );
  assert.match(
    research,
    /must match `ADR-\\d\{4\}`/,
    "the research prompt must say why an invented id is rejected",
  );
});
