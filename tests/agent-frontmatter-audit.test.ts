// Role-prompt-body audit tests (tickets 22/23/25, revised by ticket 13).
// Every workflow role's prompt ships in the engine bundle at
// `lib/engine/langgraph/prompts/dsf-<role>.md` — the files `renderPrompt`
// actually reads at dispatch time. These tests enforce prompt **discipline**
// on the bundle: the engine refuses on stale evidence / empty analysis /
// missing artifact_id correctly, so the real bug is workers emitting the
// wrong shape in the first place; the audit must catch a missing discipline
// line so a regression in the prompt is caught at test time, not at run time.
//
// The opencode-facing frontmatter audit (the flat permission surface that
// shipped inside the retired `agents/dsf-*.md` + `.opencode/agents/`
// symlinks) was removed with ticket 13 / ADR-0011 — opencode no longer
// consumes these prompts as agents. The per-role permission policy still
// lives in the engine gate and is pinned by `tests/engine/harness-gate.test.ts`.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { parseRolePromptSections } from "../lib/engine/langgraph/role-prompt-sections.ts";

function stripFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/u, "");
}

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PROMPTS_DIR = join(PROJECT_ROOT, "lib", "engine", "langgraph", "prompts");

const DSF_ROLE_PROMPTS = [
  "dsf-triage.md",
  "dsf-refine.md",
  "dsf-implement.md",
  "dsf-review.md",
  "dsf-verify.md",
  "dsf-merge.md",
  "dsf-ci.md",
] as const;

// `dsf-research.md` is a role prompt that is deliberately outside
// `DSF_ROLE_PROMPTS` — the research subgraph emits a `research_artifact`
// envelope (`lib/engine/langgraph/subgraphs/research.ts`), not a
// `<role>_analysis` field, so the discipline rules keyed on
// `ROLE_ANALYSIS_FIELD` do not apply to it. It still has a role-prompt file
// to read and a `## Phase-1 user prompt` section to carry.
type RolePromptName = (typeof DSF_ROLE_PROMPTS)[number] | "dsf-research.md";

function readRolePrompt(name: RolePromptName): string {
  return readFileSync(join(PROMPTS_DIR, name), "utf8");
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
  const body = readRolePrompt("dsf-refine.md");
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
  const body = readRolePrompt("dsf-implement.md");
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
  // dsf-research) and the `**Research:**` provenance line. The prompt
  // must name both so the agent knows to consume them at the Library
  // grounding step.
  const body = readRolePrompt("dsf-implement.md");
  assert.match(
    body,
    /\*\*Resolved Libraries:\*\*/,
    "dsf-implement.md Inputs section must name the **Resolved Libraries:** preamble field",
  );
  assert.match(
    body,
    /\*\*Research:\*\*/,
    "dsf-implement.md Inputs section must name the **Research:** preamble field",
  );
});

test("prompt body: implement carries a Library grounding (write_todo workflow) section (ticket 01)", () => {
  // The grounding workflow enumerates each resolved library as a
  // write_todo item and consumes the surface hint before any code edit.
  // The section heading and body tokens must be present so the
  // discipline survives a future prompt rewrite.
  const body = readRolePrompt("dsf-implement.md");
  assert.match(
    body,
    /## Library grounding \(write_todo workflow\)/,
    "dsf-implement.md must carry a '## Library grounding (write_todo workflow)' section",
  );
  // The section body must reference the tool and the research surface
  // hint. The section ends at the next `## ` heading or end of file.
  const sectionMatch = /## Library grounding \(write_todo workflow\)([\s\S]*?)(?=\n## |\n*$)/.exec(body);
  assert.ok(
    sectionMatch !== null,
    "dsf-implement.md Library grounding section must have a body",
  );
  assert.match(
    sectionMatch![1]!,
    /write_todo/,
    "dsf-implement.md Library grounding section body must contain the literal 'write_todo'",
  );
  assert.match(
    sectionMatch![1]!,
    /surface/,
    "dsf-implement.md Library grounding section body must contain the literal 'surface'",
  );
});

test("prompt body: implement T12 block lists Library surface contradiction (ticket 01)", () => {
  // The four T12 trigger categories: required system outside spec,
  // dependency violates an ADR, infrastructure unspecified, and library
  // surface contradiction (added in this ticket). The fourth trigger
  // names the contradiction and gives a scope_change_reason template.
  const body = readRolePrompt("dsf-implement.md");
  assert.match(
    body,
    /library surface contradiction/i,
    "dsf-implement.md Scope change block must mention 'library surface contradiction'",
  );
  assert.match(
    body,
    /<name>@<version>/,
    "dsf-implement.md Scope change block must include the '<name>@<version>' scope_change_reason template",
  );
});

test("prompt body: implement tool allowlist does not include context7_query (NFR-1 pin)", () => {
  // Regression pin for ticket 01's NFR-1: implement reads what research
  // wrote; it does not re-query context7 at implementation time. Adding
  // context7_query to implement's RoleTooling.tools is Option B from the
  // plan; future work that flips this test to red must also update the
  // off-engine contract (mirroring dsf-research's precondition refusal).
  const schemasSrc = readFileSync(
    join(PROJECT_ROOT, "skills", "dsf-implement", "schemas.ts"),
    "utf8",
  );
  const allowlistMatch = /RoleTooling[\s\S]*?tools:\s*\[([\s\S]*?)\]/.exec(schemasSrc);
  assert.ok(
    allowlistMatch !== null,
    "skills/dsf-implement/schemas.ts must declare RoleTooling.tools",
  );
  assert.doesNotMatch(
    allowlistMatch![1]!,
    /"context7_query"/,
    "skills/dsf-implement/schemas.ts RoleTooling.tools must NOT include 'context7_query' (NFR-1; Option B is a future ticket)",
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
  const body = readRolePrompt("dsf-triage.md");
  assert.match(
    body,
    /body_quote/i,
    "dsf-triage.md must require body_quote in triage_analysis",
  );
  assert.match(
    body,
    /verbatim.*ticket body|ticket body.*verbatim/i,
    "dsf-triage.md must describe body_quote as verbatim text from the ticket body",
  );
  assert.match(
    body,
    /read_file/i,
    "dsf-triage.md must direct the agent to read_file on the ticket_path",
  );
  assert.match(
    body,
    /write_todo/,
    "dsf-triage.md must instruct the agent to track its run via write_todo",
  );
  assert.match(
    body,
    /precondition/i,
    "dsf-triage.md must label read_file as a precondition (not a soft suggestion)",
  );
});

// Ticket 25 — generalize the discipline rules to every DSF role prompt.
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

test("prompt body: every DSF role prompt forbids non-produced evidence_refs (ticket 25)", () => {
  for (const name of DSF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    assert.match(
      body,
      /Never cite a non-produced artifact as evidence/i,
      `${name} must forbid non-produced evidence_refs (ticket 22 / 25)`,
    );
  }
});

test("prompt body: every DSF role prompt forbids an empty <role>_analysis (ticket 25)", () => {
  for (const name of DSF_ROLE_PROMPTS) {
    const role = name.replace(/^dsf-/, "").replace(/\.md$/, "");
    const field = ROLE_ANALYSIS_FIELD[role];
    assert.ok(field, `no analysis-field mapping for role ${role}`);
    const body = readRolePrompt(name);
    const re = new RegExp(`Never return an empty \`${field}\``, "i");
    assert.match(body, re, `${name} must forbid an empty ${field} block (ticket 23 / 25)`);
  }
});

test("prompt body: every DSF role prompt requires artifact_id on output_artifacts (ticket 25)", () => {
  for (const name of DSF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    assert.match(
      body,
      /Every `output_artifacts(?:\[\])?` row must carry `artifact_id`/i,
      `${name} must require artifact_id on output_artifacts (ticket 24 / 25)`,
    );
  }
});

// Frontmatter discipline (ticket role-prompt-source-of-truth/01). The runtime
// never parses YAML frontmatter from `lib/engine/langgraph/prompts/dsf-*.md`
// — only `description:` is meaningful (kept as the one human-oriented key
// so files still self-describe when read in isolation). `mode`, `temperature`,
// and `permission` are dead documentation; the canonical permissions live in
// `lib/engine/harness-permissions.ts`, and temperature is a model/provider
// concern (deferred — see ticket 01's out-of-scope note).

test("prompt frontmatter: every DSF role prompt carries a non-empty description (ticket 01)", () => {
  for (const name of DSF_ROLE_PROMPTS) {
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

test("prompt frontmatter: no DSF role prompt carries a 'temperature:' key (ticket 01)", () => {
  for (const name of DSF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
    assert.ok(fm !== null && fm[1] !== undefined, `${name} must have a YAML frontmatter block`);
    assert.ok(
      !/^temperature\s*:/m.test(fm![1]!),
      `${name} frontmatter must not declare 'temperature:' (route/provider concern, not role)`,
    );
  }
});

test("prompt frontmatter: no DSF role prompt carries a top-level 'mode:' key (ticket 01)", () => {
  for (const name of DSF_ROLE_PROMPTS) {
    const body = readRolePrompt(name);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
    assert.ok(fm !== null && fm[1] !== undefined, `${name} must have a YAML frontmatter block`);
    assert.ok(
      !/^mode\s*:/m.test(fm![1]!),
      `${name} frontmatter must not declare a 'mode:' key (opencode-era carryover; engine does not read it)`,
    );
  }
});

test("prompt frontmatter: no DSF role prompt declares a 'permission:' block (ticket 01)", () => {
  // Canonical permissions are in `lib/engine/harness-permissions.ts`. The
  // embedded copies in the .md frontmatter drifted silently from that
  // source, so the only safe stance is no copy at all.
  for (const name of DSF_ROLE_PROMPTS) {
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
    "dsf-triage.md",
    "dsf-refine.md",
    "dsf-review.md",
    "dsf-verify.md",
    "dsf-research.md",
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
// in `dsf-refine.md` so the subgraph can interpolate the feature-scoped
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
  for (const name of DSF_ROLE_PROMPTS) {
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
// section of dsf-refine.md, so the model echoed it. The prompt now
// fences the off-engine behavior under "Standalone contract" and
// explicitly tells the in-engine branch not to echo the off-engine
// text in the `reason` field, the spec frontmatter, or the audit.
test("prompt body: refine keeps the off-engine absence marker out of the in-engine path", () => {
  const body = readRolePrompt("dsf-refine.md");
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
    "dsf-refine.md Preconditions must not assert that the spec carries the off-engine absence marker — the model echoed that sentence in the r3 in-engine audit reason",
  );
  assert.doesNotMatch(
    sections.system,
    /absence marker .* (?:applied|forced into existence|skipped)/i,
    "dsf-refine.md Preconditions must not narrate the off-engine state being applied — that is what the r3 model lifted",
  );
  // And the in-engine section must tell the model not to echo off-engine text.
  assert.match(
    sections.system,
    /Do not echo off-engine phrasing|Do not echo "research phase skipped"|Do not echo .*absence marker|does \*\*not\*\* apply to your run/i,
    "dsf-refine.md Preconditions must explicitly tell the in-engine branch not to echo off-engine text in the `reason`",
  );
  // The off-engine "Standalone contract" section keeps the marker —
  // that is its only home now.
  const full = readFileSync(
    new URL(
      "../lib/engine/langgraph/prompts/dsf-refine.md",
      import.meta.url,
    ),
    "utf8",
  );
  const standaloneIdx = full.indexOf("## Standalone contract");
  assert.ok(standaloneIdx > 0, "dsf-refine.md must keep the Standalone contract section");
  const standaloneSection = full.slice(standaloneIdx);
  assert.match(
    standaloneSection,
    /context7=0, web_search=0, anchors=N/,
    "the off-engine absence marker must remain in the Standalone contract section",
  );
});