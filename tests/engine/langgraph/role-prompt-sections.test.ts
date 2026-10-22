// Unit tests for `parseRolePromptSections` (ticket 02). The parser splits
// a role-prompt file's body into three named slots so workflow-role
// subgraphs can read the system instructions, the phase-1 user prompt,
// and the optional corrective prompt from a single markdown file.
//
// Heading detection is `^## ` only (top-of-line, no leading whitespace),
// so body prose that mentions `## ` mid-line never splits the document.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseRolePromptSections,
  withInvocationUserTurn,
} from "../../../lib/engine/langgraph/role-prompt-sections.ts";

const USER_HEADING = "## Phase-1 user prompt";
const CORRECTIVE_HEADING = "## Corrective prompt (phase-2 parse failure)";

test("parseRolePromptSections: empty input returns empty system only", () => {
  const out = parseRolePromptSections("");
  assert.equal(out.system, "");
  assert.equal(out.user, undefined);
  assert.equal(out.corrective, undefined);
});

test("parseRolePromptSections: frontmatter-only input is all system", () => {
  const content =
    "---\ndescription: Triage for DSF\n---\n\n# DSF Triage Sub-agent\n\n" +
    "You are the Triage Sub-agent.\n\n## Tool allowlist\n\nread-only.";
  const out = parseRolePromptSections(content);
  assert.ok(out.system.includes("DSF Triage Sub-agent"));
  assert.ok(out.system.includes("Tool allowlist"));
  assert.ok(out.system.includes("read-only."));
  assert.equal(out.user, undefined);
  assert.equal(out.corrective, undefined);
});

test("parseRolePromptSections: ## Phase-1 user prompt splits system from user", () => {
  const content =
    "# DSF Triage Sub-agent\n\nYou triage.\n\n" +
    USER_HEADING + "\n\nStep 1: read_file on the ticket path.\nStep 2: classify.\n";
  const out = parseRolePromptSections(content);
  assert.ok(out.system.startsWith("# DSF Triage Sub-agent"));
  assert.ok(out.system.includes("You triage."));
  assert.ok(!out.system.includes("Step 1"));
  assert.ok(out.user !== undefined);
  assert.ok(out.user.includes("Step 1: read_file"));
  assert.ok(out.user.includes("Step 2: classify"));
  assert.equal(out.corrective, undefined);
});

test("parseRolePromptSections: ## Corrective prompt (phase-2 parse failure) splits corrective", () => {
  const content =
    "# DSF Triage Sub-agent\n\nYou triage.\n\n" +
    CORRECTIVE_HEADING + "\n\nRe-emit your envelope as a single JSON object.\n";
  const out = parseRolePromptSections(content);
  assert.ok(out.system.includes("You triage."));
  assert.equal(out.user, undefined);
  assert.ok(out.corrective !== undefined);
  assert.ok(out.corrective.includes("Re-emit your envelope"));
});

test("parseRolePromptSections: both named sections in one file return three slots", () => {
  const content =
    "# DSF Triage Sub-agent\n\nYou triage.\n\n" +
    USER_HEADING + "\n\nStep 1: read_file.\n\n" +
    CORRECTIVE_HEADING + "\n\nRe-emit JSON.\n";
  const out = parseRolePromptSections(content);
  assert.ok(out.system.includes("DSF Triage Sub-agent"));
  assert.ok(out.user !== undefined);
  assert.ok(out.user.includes("Step 1: read_file"));
  assert.ok(out.corrective !== undefined);
  assert.ok(out.corrective.includes("Re-emit JSON"));
});

test("parseRolePromptSections: unrecognized ## heading stops the named slot; body returns to system", () => {
  // `## Hard rules` is not one of the named sections. The body up to
  // it stays in the user slot that opened just before it; the heading
  // line and the body below it return to `system` because no further
  // named slot opened.
  const content =
    "# Triage\n\nintro.\n\n" +
    USER_HEADING + "\n\nStep 1 line.\n\n## Hard rules\n\n- Never paraphrase.\n";
  const out = parseRolePromptSections(content);
  assert.ok(out.user !== undefined, "user must be defined when one named heading opened");
  assert.ok(out.user.includes("Step 1 line."));
  assert.ok(!out.user.includes("Never paraphrase"), "body after the unrecognized heading must not bleed into user");
  assert.ok(out.system.includes("Hard rules"), "the unrecognized heading line ends up in system");
  assert.ok(out.system.includes("Never paraphrase."), "body after the unrecognized heading returns to system");
});

test("parseRolePromptSections: mid-line ## does NOT split", () => {
  const content =
    "# Triage\n\nReference: " + USER_HEADING + " should be obeyed.\n\nend.\n";
  const out = parseRolePromptSections(content);
  // The line "Reference: ## Phase-1 user prompt should be obeyed." is
  // not a heading because the heading marker is mid-line. So `system`
  // contains the entire body and `user` is undefined.
  assert.ok(out.system.includes("Reference:"));
  assert.ok(out.system.includes("## Phase-1 user prompt should be obeyed"));
  assert.equal(out.user, undefined);
});

test("parseRolePromptSections: leading-whitespace ## does NOT split", () => {
  const content =
    "# Triage\n\nintro.\n\n  " + USER_HEADING + "\n\nStep 1.\n";
  const out = parseRolePromptSections(content);
  assert.equal(out.user, undefined);
  assert.ok(out.system.includes("## Phase-1 user prompt"));
});

test("parseRolePromptSections: a section followed by no further ## headings runs to EOF", () => {
  const content =
    USER_HEADING + "\n\nStep 1.\nStep 2.\nStep 3.\n";
  const out = parseRolePromptSections(content);
  assert.equal(out.system, "", "system is empty when a heading opens at the start of the body");
  assert.ok(out.user !== undefined);
  assert.ok(out.user.includes("Step 1."));
  assert.ok(out.user.includes("Step 2."));
  assert.ok(out.user.includes("Step 3."));
});

test("parseRolePromptSections: another ## heading after user closes the user slot", () => {
  const content =
    USER_HEADING + "\n\nStep 1.\n\n## Hard rules\n\n- never paraphrase.\n";
  const out = parseRolePromptSections(content);
  assert.ok(out.user !== undefined);
  assert.ok(out.user.includes("Step 1."));
  // The `## Hard rules` heading closes the user slot; everything after it
  // falls back into `system` (no further named heading has opened).
  assert.ok(out.system.includes("Hard rules"));
  assert.ok(out.system.includes("never paraphrase."));
});

// `withInvocationUserTurn` (ticket `corridor-2026-10-22/18`): the skill bridge
// hands a role's invocation in as `input.prompt`, and `renderPrompt` treats a
// supplied prompt as a replacement for the role file. For research that meant
// the model ran on the invocation JSON alone — no procedure, no hard rules, no
// corrective section — so the file has to be composed with the invocation, not
// swapped for it.

const ROLE_FILE =
  "# Role\n\nYou are the Sub-agent.\n\n## Hard rules\n\n- Never invent ids.\n\n" +
  `${USER_HEADING}\n\nProduce the artifact.\n\n` +
  `${CORRECTIVE_HEADING}\n\nRe-emit the envelope.\n\n` +
  "## Preconditions\n\nCheck the tools.\n";

test("withInvocationUserTurn: keeps system and corrective, appends the invocation", () => {
  const before = parseRolePromptSections(ROLE_FILE);
  const composed = withInvocationUserTurn(
    ROLE_FILE,
    "Skill invocation input (role 'research'):\n{ \"ticket_id\": \"01\" }",
  );
  const after = parseRolePromptSections(composed);

  assert.equal(after.system, before.system, "system instructions must survive verbatim");
  assert.equal(after.corrective, before.corrective, "the corrective section must survive verbatim");
  assert.ok(
    after.user?.includes("Produce the artifact."),
    "the file's own phase-1 guidance must survive",
  );
  assert.match(
    after.user ?? "",
    /Skill invocation input \(role 'research'\)/,
    "the invocation must be the tail of the user turn",
  );
  assert.ok(
    (after.user ?? "").indexOf("Produce the artifact.") <
      (after.user ?? "").indexOf("Skill invocation input"),
    "guidance first, invocation last",
  );
});

test("withInvocationUserTurn: an empty invocation leaves the prompt untouched", () => {
  assert.equal(withInvocationUserTurn(ROLE_FILE, "   \n "), ROLE_FILE);
});

test("withInvocationUserTurn: a prompt with no phase-1 section still gets the invocation", () => {
  const bare = "# Role\n\nYou are the Sub-agent.\n";
  const out = parseRolePromptSections(withInvocationUserTurn(bare, "do the thing"));
  assert.equal(out.system, "# Role\n\nYou are the Sub-agent.");
  assert.equal(out.user, `${USER_HEADING}\n\ndo the thing`);
});
