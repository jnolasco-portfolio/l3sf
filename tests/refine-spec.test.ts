import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SPEC_ELEMENTS,
  SPEC_SECTION_HEADINGS,
  buildRefineAnalysis,
} from "../lib/refine-analysis.ts";
import {
  parseRefineSpec,
  missingSpecElementsFromSpec,
  specMetadataMatches,
  parseChangelog,
  appendChangelogEntry,
} from "../lib/refine-spec.ts";

function makeSpecContent(sections: readonly string[], extra = ""): string {
  const body = sections
    .map((s) => `## ${s}\n\nSome content under ${s}.\n`)
    .join("\n");
  return `---\nspec_version: "1.0.0"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo Feature\n\nIntro.\n\n${body}\n${extra}`;
}

const ALL_HEADINGS = [...SPEC_ELEMENTS].map((e) => SPEC_SECTION_HEADINGS[e]);

test("parseRefineSpec parses a complete spec and reports all sections", () => {
  const content = makeSpecContent(ALL_HEADINGS);
  const result = parseRefineSpec(content);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.spec.spec_version, "1.0.0");
  assert.equal(result.spec.acceptance_criteria_version, "1.0.0");
  assert.deepEqual(result.spec.sections, [...SPEC_ELEMENTS]);
});

test("parseRefineSpec reports every section present in any order", () => {
  const reversed = [...ALL_HEADINGS].reverse();
  const content = makeSpecContent(reversed);
  const result = parseRefineSpec(content);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual([...result.spec.sections].sort(), [...SPEC_ELEMENTS].sort());
});

test("parseRefineSpec rejects content without a frontmatter block", () => {
  const result = parseRefineSpec(`# Demo\n\n## ${ALL_HEADINGS[0]}\n\nBody.\n`);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "frontmatter"));
  }
});

test("parseRefineSpec rejects content missing spec_version", () => {
  const content = `---\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo\n\n${ALL_HEADINGS.map(
    (s) => `## ${s}\n\nBody.\n`,
  ).join("\n")}`;
  const result = parseRefineSpec(content);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "spec_version"));
  }
});

test("parseRefineSpec rejects content missing acceptance_criteria_version", () => {
  const content = `---\nspec_version: "1.0.0"\n---\n\n# Demo\n\n${ALL_HEADINGS.map(
    (s) => `## ${s}\n\nBody.\n`,
  ).join("\n")}`;
  const result = parseRefineSpec(content);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "acceptance_criteria_version"));
  }
});

test("parseRefineSpec tolerates missing sections but names them via missingSpecElementsFromSpec", () => {
  const missingTwo = ALL_HEADINGS.filter(
    (h) => h !== "Open Questions" && h !== "Applicable ADRs",
  );
  const content = makeSpecContent(missingTwo);
  const result = parseRefineSpec(content);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const missing = missingSpecElementsFromSpec(result.spec.sections);
  assert.deepEqual([...missing].sort(), ["open_questions", "applicable_adrs"].sort());
});

test("parseRefineSpec ignores headings that are not template sections", () => {
  const content =
    makeSpecContent(ALL_HEADINGS) +
    "\n## Appendix: Derivation Notes\n\nNot a tracked element.\n";
  const result = parseRefineSpec(content);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.spec.sections.includes("open_questions"), true);
  // The appendix heading must not be mapped to any element.
  assert.equal(result.spec.sections.length, SPEC_ELEMENTS.length);
});

test("parseRefineSpec strips quotes from frontmatter values", () => {
  const content = makeSpecContent(ALL_HEADINGS, "ignored");
  const result = parseRefineSpec(content);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.spec.spec_version, "1.0.0");
});

test("specMetadataMatches is true when versions align and every section is present", () => {
  const analysis = buildRefineAnalysis({
    spec_path: ".scratch/dsf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
  });
  const result = parseRefineSpec(makeSpecContent(ALL_HEADINGS));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(specMetadataMatches(analysis, result.spec), true);
});

test("specMetadataMatches is false when the spec version diverges", () => {
  const analysis = buildRefineAnalysis({
    spec_path: ".scratch/dsf-v0/spec.md",
    spec_version: "1.1.0",
    acceptance_criteria_version: "1.0.0",
  });
  const result = parseRefineSpec(makeSpecContent(ALL_HEADINGS));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(specMetadataMatches(analysis, result.spec), false);
});

test("specMetadataMatches is false when a required section is missing", () => {
  const analysis = buildRefineAnalysis({
    spec_path: ".scratch/dsf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
  });
  const partial = ALL_HEADINGS.filter((h) => h !== "Rollback Considerations");
  const result = parseRefineSpec(makeSpecContent(partial));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(specMetadataMatches(analysis, result.spec), false);
});

// ---------------------------------------------------------------------------
// Changelog tests (ADR-0015 / G3).
// ---------------------------------------------------------------------------

const SPEC_WITH_CHANGELOG = `---
spec_version: "1.1.0"
acceptance_criteria_version: "1.0.0"
---

# Demo

## Problem Statement

Initial.

## Changelog

### [1.1.0] 2026-10-02

**Summary:** Tightened FR-2 to reference persisted store.
**Affected sections:** functional_requirements, open_questions.
**Trigger:** T09 request_changes.

### [1.0.0] 2026-10-01

**Summary:** Initial spec written for ticket 01.
**Affected sections:** problem_statement, functional_requirements, testable_acceptance_criteria, open_questions.
**Trigger:** T06 initial spec.
`;

test("parseChangelog reads entries in descending date order", () => {
  const result = parseChangelog(SPEC_WITH_CHANGELOG);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0]?.spec_version, "1.1.0");
  assert.equal(result.entries[0]?.summary, "Tightened FR-2 to reference persisted store.");
  assert.equal(result.entries[0]?.trigger, "T09 request_changes.");
  assert.equal(result.entries[1]?.spec_version, "1.0.0");
  assert.equal(result.entries[1]?.summary, "Initial spec written for ticket 01.");
  assert.equal(result.entries[1]?.trigger, "T06 initial spec.");
});

test("parseChangelog returns empty array when section is absent", () => {
  const noChangelog = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Problem Statement
Body.
`;
  const result = parseChangelog(noChangelog);
  assert.equal(result.entries.length, 0);
  assert.equal(result.issues.length, 0);
});

test("appendChangelogEntry prepends new entry before existing ones", () => {
  const result = appendChangelogEntry({
    content: SPEC_WITH_CHANGELOG,
    entry: {
      spec_version: "1.2.0",
      acceptance_criteria_version: "1.1.0",
      date: "2026-10-03",
      summary: "New entry added at top.",
      affected_sections: ["testable_acceptance_criteria"],
      trigger: "T06",
    },
  });
  // The new entry should appear before the existing 1.1.0 entry.
  assert.ok(result.indexOf("### [1.2.0] 2026-10-03") < result.indexOf("### [1.1.0] 2026-10-02"));
  // The frontmatter versions must remain unchanged.
  assert.ok(result.startsWith("---\nspec_version: \"1.1.0\""));
});

test("appendChangelogEntry creates section when absent", () => {
  const noSection = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Problem Statement
Body.
`;
  const result = appendChangelogEntry({
    content: noSection,
    entry: {
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.0.0",
      date: "2026-10-01",
      summary: "Initial spec.",
      affected_sections: ["problem_statement"],
      trigger: "T06 initial spec",
    },
  });
  assert.ok(result.includes("## Changelog"));
  assert.ok(result.includes("### [1.0.0] 2026-10-01"));
});