import { test } from "node:test";
import assert from "node:assert/strict";

import {
  evaluateBoot,
  type BootCheckInputs,
  type BootCheckResult,
} from "../lib/boot-check.ts";

const TRACKER_PRESENT = `# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in \`.scratch/\`.
`;

const TRACKER_PRESENT_NO_VALID_TITLE = `# Some other heading

This file has no tracker declaration.
`;

function inputs(overrides: Partial<BootCheckInputs>): BootCheckInputs {
  return {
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
  expected: "tracker_unconfigured",
): void {
  assertRefused(result);
  assert.equal(result.refusalCode, expected);
}

test("evaluateBoot: ready when the tracker doc declares a valid title (Local Markdown)", () => {
  const result = evaluateBoot(inputs({}));
  assert.deepEqual(result, { kind: "ready" });
});

test("evaluateBoot: refused tracker_unconfigured when docs/agents/issue-tracker.md is missing", () => {
  const result = evaluateBoot(inputs({ issueTrackerMdContent: null }));
  assertRefusalCode(result, "tracker_unconfigured");
});

test("evaluateBoot: refused tracker_unconfigured when the tracker doc has no '# Issue tracker:' title", () => {
  const result = evaluateBoot(
    inputs({ issueTrackerMdContent: TRACKER_PRESENT_NO_VALID_TITLE }),
  );
  assertRefusalCode(result, "tracker_unconfigured");
});

test("evaluateBoot: refusal messages are distinct per refusal code", () => {
  const missing = evaluateBoot(inputs({ issueTrackerMdContent: null }));
  assertRefused(missing);
  // Single refusal code today (`tracker_unconfigured`); the test pins the
  // contract so a future code addition doesn't accidentally collide.
  assert.equal(missing.refusalCode, "tracker_unconfigured");
  assert.match(missing.message, /issue-tracker\.md/);
});
