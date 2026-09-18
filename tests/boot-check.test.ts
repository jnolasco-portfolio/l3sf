import { test } from "node:test";
import assert from "node:assert/strict";

import {
  evaluateBoot,
  type BootCheckInputs,
  type BootCheckResult,
} from "../lib/boot-check.ts";

const SCAFFOLD_PRESENT = `## Agent skills

### Issue tracker

Issues live as markdown files.
`;

const SCAFFOLD_PRESENT_ALTERNATE_HEADING_CASE =
  "## AGENT SKILLS\n\nSome content\n";

const SCAFFOLD_PRESENT_BUT_DEEPLY_NESTED = `# Top heading

## A heading

Some content.

## Agent skills

Real content here.
`;

const TRACKER_PRESENT = `# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in \`.scratch/\`.
`;

const SCAFFOLD_ABSENT_WRONG_HEADING = `# Top heading

## Some other section

Content here.
`;

const SCAFFOLD_ABSENT_NO_AGENTS_MD_LIKE_HEADING = `# Agent skills guide

(no heading level 2)
`;

function inputs(overrides: Partial<BootCheckInputs>): BootCheckInputs {
  return {
    agentsMdContent: SCAFFOLD_PRESENT,
    isSelfHosting: false,
    issueTrackerMdContent: TRACKER_PRESENT,
    ...overrides,
  };
}

function assertRefused(result: BootCheckResult): asserts result is Extract<
  BootCheckResult,
  { kind: "refused" }
> {
  assert.equal(result.kind, "refused");
}

function assertRefusalCode(
  result: BootCheckResult,
  expected: "missing-scaffold" | "self-hosting" | "tracker_unconfigured",
): void {
  assertRefused(result);
  assert.equal(result.refusalCode, expected);
}

test("evaluateBoot: ready when scaffold block is present and not self-hosting", () => {
  const result = evaluateBoot(inputs({}));
  assert.deepEqual(result, { kind: "ready" });
});

test("evaluateBoot: ready when scaffold heading is uppercase ('## AGENT SKILLS')", () => {
  const result = evaluateBoot(
    inputs({ agentsMdContent: SCAFFOLD_PRESENT_ALTERNATE_HEADING_CASE }),
  );
  assert.deepEqual(result, { kind: "ready" });
});

test("evaluateBoot: ready when scaffold heading is one of many H2s in the file", () => {
  const result = evaluateBoot(
    inputs({ agentsMdContent: SCAFFOLD_PRESENT_BUT_DEEPLY_NESTED }),
  );
  assert.deepEqual(result, { kind: "ready" });
});

test("evaluateBoot: refused missing-scaffold when AGENTS.md does not exist", () => {
  const result = evaluateBoot(inputs({ agentsMdContent: null }));
  assertRefusalCode(result, "missing-scaffold");
});

test("evaluateBoot: refused missing-scaffold when AGENTS.md has no '## Agent skills' block", () => {
  const result = evaluateBoot(
    inputs({ agentsMdContent: SCAFFOLD_ABSENT_WRONG_HEADING }),
  );
  assertRefusalCode(result, "missing-scaffold");
});

test("evaluateBoot: refused missing-scaffold when only an H1 'Agent skills' heading exists", () => {
  const result = evaluateBoot(
    inputs({ agentsMdContent: SCAFFOLD_ABSENT_NO_AGENTS_MD_LIKE_HEADING }),
  );
  assertRefusalCode(result, "missing-scaffold");
});

test("evaluateBoot: refused self-hosting when orchestrator file is a symlink to the DSF source repo", () => {
  const result = evaluateBoot(inputs({ isSelfHosting: true }));
  assertRefusalCode(result, "self-hosting");
});

test("evaluateBoot: refused messages are distinct per refusal code", () => {
  const missing = evaluateBoot(inputs({ agentsMdContent: null }));
  const selfHost = evaluateBoot(inputs({ isSelfHosting: true }));
  assertRefused(missing);
  assertRefused(selfHost);
  assert.notEqual(missing.refusalCode, selfHost.refusalCode);
  assert.notEqual(missing.message, selfHost.message);
});

test("evaluateBoot: missing-scaffold refusal includes the missing prerequisite in the message", () => {
  const result = evaluateBoot(inputs({ agentsMdContent: null }));
  assertRefused(result);
  assert.match(result.message, /AGENTS\.md/i);
  assert.match(result.message, /Agent skills/i);
});

test("evaluateBoot: self-hosting refusal mentions 'matt's skills' (per spec)", () => {
  const result = evaluateBoot(inputs({ isSelfHosting: true }));
  assertRefused(result);
  assert.match(result.message, /matt/i);
});

test("evaluateBoot: missing-scaffold refusal takes priority over self-hosting refusal", () => {
  const result = evaluateBoot(
    inputs({ agentsMdContent: null, isSelfHosting: true }),
  );
  assertRefusalCode(result, "missing-scaffold");
});

test("evaluateBoot: refused tracker_unconfigured when docs/agents/issue-tracker.md is missing", () => {
  const result = evaluateBoot(inputs({ issueTrackerMdContent: null }));
  assertRefusalCode(result, "tracker_unconfigured");
});

test("evaluateBoot: refused tracker_unconfigured when docs/agents/issue-tracker.md has no '# Issue tracker:' title", () => {
  const result = evaluateBoot(
    inputs({
      issueTrackerMdContent:
        "# Some other heading\n\nThis file has no tracker declaration.\n",
    }),
  );
  assertRefusalCode(result, "tracker_unconfigured");
});
