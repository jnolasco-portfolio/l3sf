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
  mergePriorChangelog,
  declaresSpecLocation,
  verifySpecClaim,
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
    spec_path: ".scratch/l3sf-v0/spec.md",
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
    spec_path: ".scratch/l3sf-v0/spec.md",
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
    spec_path: ".scratch/l3sf-v0/spec.md",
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

// Regression pin for the soft finding from ticket 02: the shared regex's
// `g` flag made `exec()` stateful across lines, silently losing every-other
// field. With all four fields present, all four must round-trip — including
// `affected_sections` and `research`, which the previous test (and the
// writer-side reorder) didn't cover.
test("parseChangelog reads all four fields (Summary, Affected sections, Trigger, Research)", () => {
  const fixture = `---
spec_version: "1.0.1"
acceptance_criteria_version: "1.0.0"
---

# Demo

Body.

## Changelog

### [1.0.1] 2026-10-15

**Summary:** Refined FR-2 to reference persisted store.
**Affected sections:** functional_requirements, testable_acceptance_criteria
**Trigger:** T09 request_changes.
**Research:** context7=2 queries, web_search=1 queries, anchors=5.
`;
  const result = parseChangelog(fixture);
  assert.equal(result.issues.length, 0);
  assert.equal(result.entries.length, 1);
  const entry = result.entries[0];
  assert.ok(entry !== undefined);
  assert.equal(entry.summary, "Refined FR-2 to reference persisted store.");
  assert.deepEqual(entry.affected_sections, [
    "functional_requirements",
    "testable_acceptance_criteria",
  ]);
  assert.equal(entry.trigger, "T09 request_changes.");
  assert.notEqual(entry.research, null);
  assert.equal(entry.research?.context7_queries, 2);
  assert.equal(entry.research?.web_searches, 1);
  assert.equal(entry.research?.codebase_anchors, 5);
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

// QA bug 07 (refine-changelog-overwrite). The Refine Sub-agent re-writes
// the spec body during its tool loop and does not reliably preserve the
// prior `## Changelog` entries, so successive `l3sf_refine` calls lose the
// audit trail. `mergePriorChangelog` re-emits the prior entries into the
// new body so two successive calls produce two entries in the file.

test("mergePriorChangelog: preserves prior entries when the new body has no changelog (QA bug 07)", () => {
  const previousSpec = `---\nspec_version: "1.0.0"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo\n\n## Problem Statement\n\nInitial.\n\n## Changelog\n\n### [1.0.0] 2026-10-01\n\n**Summary:** Initial spec written for ticket 01.\n**Affected sections:** problem_statement.\n**Trigger:** T06 initial spec.\n`;
  const newBody = `---\nspec_version: "1.0.1"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo\n\n## Problem Statement\n\nRefined.\n`;
  const merged = mergePriorChangelog(previousSpec, newBody);
  // The prior entry survives.
  assert.ok(merged.includes("### [1.0.0] 2026-10-01"), "prior entry must be preserved");
  assert.ok(merged.includes("**Summary:** Initial spec written for ticket 01."));
  // The new content survives.
  assert.ok(merged.includes("Refined."));
  // The merged body still parses to one entry (preserved order).
  const parsed = parseChangelog(merged);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0]?.spec_version, "1.0.0");
});

test("mergePriorChangelog: preserves prior entries when the new body has a partial changelog (QA bug 07)", () => {
  const previousSpec = `---\nspec_version: "1.0.0"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo\n\n## Changelog\n\n### [1.0.0] 2026-10-01\n\n**Summary:** Initial spec.\n**Trigger:** T06 initial spec.\n\n### [0.9.0] 2026-09-28\n\n**Summary:** Earlier draft.\n**Trigger:** T06 initial spec.\n`;
  const newBody = `---\nspec_version: "1.1.0"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo\n\n## Problem Statement\n\nRefined.\n\n## Changelog\n\n### [1.1.0] 2026-10-13\n\n**Summary:** Sub-agent added a new entry.\n**Trigger:** T06.\n`;
  const merged = mergePriorChangelog(previousSpec, newBody);
  // New entry first (newest), then prior entries. No duplicates.
  const parsed = parseChangelog(merged);
  assert.equal(parsed.entries.length, 3);
  const versions = parsed.entries.map((e) => e.spec_version);
  assert.deepEqual(versions, ["1.1.0", "1.0.0", "0.9.0"]);
});

test("mergePriorChangelog: returns body unchanged when the prior spec has no changelog", () => {
  const previousSpec = `---\nspec_version: "1.0.0"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo\n\n## Problem Statement\n\nInitial.\n`;
  const newBody = `---\nspec_version: "1.0.1"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo\n\n## Problem Statement\n\nRefined.\n`;
  const merged = mergePriorChangelog(previousSpec, newBody);
  assert.equal(merged, newBody);
});

test("mergePriorChangelog: returns body unchanged when previousSpec is null", () => {
  const newBody = `---\nspec_version: "1.0.0"\n---\n\n# Demo\n`;
  assert.equal(mergePriorChangelog(null, newBody), newBody);
});
// --- declaresSpecLocation -------------------------------------------------
//
// The predicate two writers share: the Refine emit node (stands down when
// another writer owns the file) and the dispatch verb (an absent local file is
// explained only by a declared location). QA r3, Bug 04.

test("declaresSpecLocation: false for no specification artifact", () => {
  assert.equal(declaresSpecLocation([]), false);
  assert.equal(
    declaresSpecLocation([{ type: "patch", uri: "file:///tmp/x.patch" }]),
    false,
  );
});

test("declaresSpecLocation: true for a real uri or a sha with no inline content", () => {
  assert.equal(
    declaresSpecLocation([
      { type: "specification", uri: "file:///repo/.scratch/f/spec.md" },
    ]),
    true,
  );
  assert.equal(
    declaresSpecLocation([
      { type: "specification", content_sha256: "abc123" },
    ]),
    true,
  );
});

test("declaresSpecLocation: false for the inline placeholder or inline-only content", () => {
  // `inline://` is the worker's marker for "engine, write this for me" — it is
  // not a location the worker owns.
  assert.equal(
    declaresSpecLocation([
      { type: "specification", uri: "inline://spec", content: "x" },
    ]),
    false,
  );
  assert.equal(
    declaresSpecLocation([{ type: "specification", content: "x" }]),
    false,
  );
  // A sha WITH inline content means the engine materialises it locally.
  assert.equal(
    declaresSpecLocation([
      { type: "specification", content: "x", content_sha256: "abc123" },
    ]),
    false,
  );
});

// --- verifySpecClaim ------------------------------------------------------
//
// The T06 file-side gate (QA r3, Bug 04). `specMetadataMatches` alone is a
// claim-only check; this adds the file. Every branch is covered here because
// the absent-file branch is unreachable through the replay harness (the emit
// node writes a file on any spec-producing envelope).

function analysisFor(overrides: {
  spec_version?: string;
  acceptance_criteria_version?: string;
} = {}) {
  return buildRefineAnalysis({
    spec_path: ".scratch/demo/spec.md",
    spec_version: overrides.spec_version ?? "1.0.0",
    acceptance_criteria_version: overrides.acceptance_criteria_version ?? "1.0.0",
  });
}

test("verifySpecClaim: ok when the file matches the claim", () => {
  const verdict = verifySpecClaim({
    specPath: ".scratch/demo/spec.md",
    specContent: makeSpecContent(ALL_HEADINGS),
    analysis: analysisFor(),
    declaresLocation: false,
  });
  assert.deepEqual(verdict, { ok: true });
});

test("verifySpecClaim: absent file is ok when the envelope declares a location", () => {
  const verdict = verifySpecClaim({
    specPath: ".scratch/demo/spec.md",
    specContent: null,
    analysis: analysisFor(),
    declaresLocation: true,
  });
  assert.deepEqual(verdict, { ok: true });
});

test("verifySpecClaim: absent file with no declared location is refused", () => {
  const verdict = verifySpecClaim({
    specPath: ".scratch/demo/spec.md",
    specContent: null,
    analysis: analysisFor(),
    declaresLocation: false,
  });
  assert.equal(verdict.ok, false);
  if (verdict.ok) return;
  assert.match(verdict.reason, /is absent and the envelope declares no specification artifact/);
});

test("verifySpecClaim: a file missing canonical sections is refused", () => {
  // The r3 shape: frontmatter agrees, the body does not back the claim.
  const thin = makeSpecContent([SPEC_SECTION_HEADINGS.problem_statement]);
  const verdict = verifySpecClaim({
    specPath: ".scratch/demo/spec.md",
    specContent: thin,
    analysis: analysisFor(),
    declaresLocation: false,
  });
  assert.equal(verdict.ok, false);
  if (verdict.ok) return;
  assert.match(verdict.reason, /missing required sections: proposed_solution/);
});

test("verifySpecClaim: a version mismatch is refused", () => {
  const verdict = verifySpecClaim({
    specPath: ".scratch/demo/spec.md",
    specContent: makeSpecContent(ALL_HEADINGS),
    analysis: analysisFor({ spec_version: "2.0.0" }),
    declaresLocation: false,
  });
  assert.equal(verdict.ok, false);
  if (verdict.ok) return;
  assert.match(verdict.reason, /spec_version: envelope claims "2\.0\.0", file has "1\.0\.0"/);
});

test("verifySpecClaim: an acceptance-criteria version mismatch is refused", () => {
  const verdict = verifySpecClaim({
    specPath: ".scratch/demo/spec.md",
    specContent: makeSpecContent(ALL_HEADINGS),
    analysis: analysisFor({ acceptance_criteria_version: "9.9.9" }),
    declaresLocation: false,
  });
  assert.equal(verdict.ok, false);
  if (verdict.ok) return;
  assert.match(verdict.reason, /acceptance_criteria_version: envelope claims "9\.9\.9"/);
});

test("verifySpecClaim: content that does not parse as a spec is refused", () => {
  const verdict = verifySpecClaim({
    specPath: ".scratch/demo/spec.md",
    specContent: "# No frontmatter, no sections\n",
    analysis: analysisFor(),
    declaresLocation: false,
  });
  assert.equal(verdict.ok, false);
  if (verdict.ok) return;
  assert.match(verdict.reason, /does not parse as a spec/);
});
