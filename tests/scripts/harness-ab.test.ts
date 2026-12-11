// The harness A/B's own generator and classifier (`scripts/harness-ab.ts`
// and `scripts/harness-ab-agents.ts`).
//
// The A/B is the thing that found four confounds in the measurement that
// preceded it, and three of those four were defects in the harness rather
// than in the thing it measured. The harness is therefore code with a
// contract, and this file is the contract's test.
//
// The parts that can be wrong silently are:
//
//   - the tool-name mapping, which must not leave a L3SF tool name in the
//     generated prompt (the arm would ask for a tool that does not exist);
//   - the semantic adaptations, which must not leave a sentence that
//     states a renamed tool's old semantics (the prompt would contradict
//     itself);
//   - the outcome classifier, which must not score a run that never
//     committed as a landed implementation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  AGENT_PERMISSION_BLOCK,
  buildA1AgentPrompt,
  buildMinimalAgentPrompt,
  buildProtocolAgentPrompt,
  SEMANTIC_ADAPTATIONS,
  TOOL_NAME_MAP,
} from "../../scripts/harness-ab-agents.ts";
import {
  buildProviderConfig,
  classifyOutcome,
  formatOutcome,
} from "../../scripts/harness-ab.ts";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const L3SF_PROMPT = readFileSync(
  join(REPO_ROOT, "lib", "engine", "langgraph", "prompts", "l3sf-implement.md"),
  "utf8",
);

test("harness-ab: the A1 prompt maps every L3SF tool name to opencode's", () => {
  const generated = buildA1AgentPrompt(L3SF_PROMPT);
  for (const [from] of TOOL_NAME_MAP) {
    assert.doesNotMatch(
      generated,
      new RegExp(`\`${from}\``),
      `the generated prompt must not ask for \`${from}\`, which opencode does not have`,
    );
  }
});

test("harness-ab: the A1 prompt keeps the L3SF prompt's substance", () => {
  const generated = buildA1AgentPrompt(L3SF_PROMPT);
  // The sections that carry the protocol.
  for (const heading of [
    "## Envelope rules",
    "## Hard rules",
    "## Per-call directive",
    "## Library grounding",
  ]) {
    assert.ok(
      generated.includes(heading),
      `the generated prompt must keep ${heading}`,
    );
  }
});

test("harness-ab: the A1 prompt does not contradict itself about the shell", () => {
  const generated = buildA1AgentPrompt(L3SF_PROMPT);
  // L3SF's `run_command` has no shell and opencode's `shell` does. A bare
  // rename would leave "There is no shell" next to a shell tool.
  assert.doesNotMatch(
    generated,
    /There is no shell/,
    "the generated prompt must not claim there is no shell",
  );
  assert.match(
    generated,
    /`shell` takes a command line and runs it through a shell/,
    "the generated prompt must state the shell tool's real semantics",
  );
});

test("harness-ab: the A1 prompt does not claim the shell returns a SHA", () => {
  const generated = buildA1AgentPrompt(L3SF_PROMPT);
  assert.doesNotMatch(
    generated,
    /`shell`'s `sha` field/,
    "the generated prompt must not name a field the shell tool does not have",
  );
  assert.match(
    generated,
    /`git rev-parse HEAD`/,
    "the generated prompt must name the command that prints the SHA",
  );
});

test("harness-ab: the audit-row instruction says the row is written with edit", () => {
  // `append_audit` writes the row through the engine's own writer.
  // opencode has no such tool, so the row is written by hand — and the
  // prompt has to say so, or the role will look for a tool that is not
  // there.
  const generated = buildA1AgentPrompt(L3SF_PROMPT);
  assert.match(
    generated,
    /existing single `## Audit` block, written with `edit`/,
    "the audit-row instruction must say the row is written with `edit`",
  );
});

test("harness-ab: every semantic adaptation matches the prompt it was written for", () => {
  // An adaptation whose pattern no longer matches is dead code, and it
  // means a sentence in the prompt now states a renamed tool's OLD
  // semantics. That is how the prompt ends up contradicting itself.
  const generated = buildA1AgentPrompt(L3SF_PROMPT);
  // The patterns are written against the prompt AFTER the names are
  // mapped, so apply the mapping before testing them.
  let mapped = L3SF_PROMPT;
  for (const [from, to] of TOOL_NAME_MAP) {
    mapped = mapped.split(`\`${from}\``).join(`\`${to}\``);
  }
  for (const { find, replace } of SEMANTIC_ADAPTATIONS) {
    assert.ok(
      find.test(mapped),
      `the adaptation ${find} matches nothing in the prompt; it is dead code`,
    );
    // The adaptation's replacement is in the generated prompt. (The
    // matched region is not required to differ: the envelope step's
    // replacement begins with the same words, and the audit-row
    // adaptation EXTENDS the matched text.)
    assert.ok(
      generated.includes(replace),
      `the adaptation's replacement text is missing from the generated prompt`,
    );
  }
});

test("harness-ab: the permission block enables doom_loop and leaves the shell open", () => {
  // Both were wrong in the first version of the harness, and both made the
  // opencode arms look worse than L3SF for reasons L3SF does not share.
  assert.match(
    AGENT_PERMISSION_BLOCK,
    /doom_loop: allow/,
    "opencode's own repeated-failure detector is a permission and must be enabled",
  );
  assert.match(
    AGENT_PERMISSION_BLOCK,
    /shell: allow/,
    "L3SF's policy gate leaves the shell unrestricted by default",
  );
  assert.doesNotMatch(
    AGENT_PERMISSION_BLOCK,
    /"node \*": allow/,
    "a narrow command allowlist penalises opencode for a restriction L3SF does not impose",
  );
});

test("harness-ab: the minimal prompt states the procedure and the tool set", () => {
  const prompt = buildMinimalAgentPrompt();
  assert.match(prompt, /exactly ONE commit/);
  assert.match(prompt, /Do not guess a commit SHA/);
  assert.match(prompt, /`read`, `glob`, `grep`, `list`, `edit` and `shell`/);
});

test("harness-ab: the protocol prompt keeps the protocol's obligations", () => {
  const prompt = buildProtocolAgentPrompt(L3SF_PROMPT);
  for (const heading of ["## Envelope rules", "## Hard rules", "## Per-call directive"]) {
    assert.ok(prompt.includes(heading), `the protocol prompt must keep ${heading}`);
  }
  assert.doesNotMatch(prompt, /There is no shell/);
});

test("harness-ab: the provider config names the route it is built for", () => {
  const config = JSON.parse(buildProviderConfig("lemonade:13305")) as {
    provider: Record<string, { options: { baseURL: string }; models: Record<string, { capabilities: { tools: boolean } }> }>;
  };
  assert.equal(
    config.provider["lemonade-local"]?.options.baseURL,
    "http://lemonade:13305/v1",
  );
  // The provider needs `capabilities.tools` or no tools are offered at all.
  const model = config.provider["lemonade-local"]?.models[
    "Ornith-1.5-35B-A3B-GGUF-Q4_K_M"
  ];
  assert.equal(model?.capabilities.tools, true);
});

test("harness-ab: the outcome classifier requires a commit", () => {
  // "The suite is green" alone does not require a commit, and a run that
  // edits the tree and never commits scores green under the loose measure.
  assert.equal(classifyOutcome("seed", "seed", "green", true), "NO-COMMIT");
  assert.equal(classifyOutcome("head", "seed", "green", true), "LANDED-GREEN");
  assert.equal(classifyOutcome("head", "seed", "green", false), "LANDED-DIRTY");
  assert.equal(classifyOutcome("head", "seed", "RED", true), "LANDED-RED");
});

test("harness-ab: the outcome line carries the provenance", () => {
  const line = formatOutcome({
    arm: "l3sf",
    run: 1,
    exitCode: 0,
    steps: 9,
    wallSeconds: 31,
    route: "lemonade:13305",
    engineCommit: "f4bc01b",
    landed: "LANDED-GREEN",
    tests: "green",
    engineVerdict: "T11",
    head: "abcdef1234567890",
  });
  // Every field the original A/B left implicit.
  assert.match(line, /ROUTE=lemonade:13305/);
  assert.match(line, /ENGINE=f4bc01b/);
  assert.match(line, /LANDED=LANDED-GREEN/);
  assert.match(line, /ENGINE_VERDICT=T11/);
});
