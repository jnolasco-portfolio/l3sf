import { test } from "node:test";
import assert from "node:assert/strict";

import { parseAcceptanceCriteriaFromSpec, renderAcceptanceChecklist, computeAcceptanceChecklistUpdate, extractGroupPointerFromPreamble } from "../../lib/ticket-file.ts";

// ADR-0031 § 1: the spec's `## Testable Acceptance Criteria` section may
// hold one subsection per slice, headed by the id of the requirement the
// criteria serve (`### FR-1 — CLI add`). The parser is group-aware: a
// criterion knows the group it sits under, and the parse result exposes the
// groups in document order.
//
// The flat view is unchanged by ADR-0014's invariant: every active criterion
// across every group, in document order, is the same list the flat parse
// produced before grouping existed.

const GROUPED_SPEC = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# Test Spec

## Testable Acceptance Criteria

### FR-1 — CLI add

- [ ] CLI \`add "buy milk"\` creates a todo, prints its id, persists to \`.todo.json\`.
- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.

### FR-2 — CLI list

- [ ] CLI \`list\` with no todos prints nothing and exits 0.
- [ ] CLI \`list\` prints todos in insertion order.
`;

const GROUPED_SPEC_WITH_DROPPED = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### FR-1 — CLI add

- [ ] CLI \`add\` creates a todo. _(lifted)_
- [ ] CLI \`add\` accepts a quoted label. _(dropped)_

### FR-2 — CLI list

- [ ] CLI \`list\` prints todos. _(refined)_
`;

const FLAT_SPEC = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

- [ ] Given X, when Y, then Z _(lifted)_
- [ ] Given A, when B, then C _(refined)_
- [ ] Given D, when E, then F _(dropped)_
`;

test("parseAcceptanceCriteriaFromSpec: a criterion carries the group id and heading it sits under", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const first = parsed.active[0];
  assert.equal(first?.groupId, "FR-1");
  assert.equal(first?.groupHeading, "CLI add");
  const second = parsed.active[2];
  assert.equal(second?.groupId, "FR-2");
  assert.equal(second?.groupHeading, "CLI list");
});

test("parseAcceptanceCriteriaFromSpec: a spec with no subsections yields no groups and null group ids", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(FLAT_SPEC);
  assert.equal(parsed.groups.length, 0);
  assert.equal(parsed.active[0]?.groupId, null);
  assert.equal(parsed.active[0]?.groupHeading, null);
  assert.equal(parsed.dropped[0]?.groupId, null);
});

test("parseAcceptanceCriteriaFromSpec: a spec with no subsections parses to today's flat lists", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(FLAT_SPEC);
  assert.equal(parsed.active.length, 2);
  assert.equal(parsed.dropped.length, 1);
  // `text` keeps the inline marker; `cleanText` is the marker-stripped
  // form the body checklist renders. Both are unchanged by grouping.
  assert.equal(parsed.active[0]?.text, "Given X, when Y, then Z _(lifted)_");
  assert.equal(parsed.active[0]?.cleanText, "Given X, when Y, then Z");
  assert.equal(parsed.active[0]?.marker, "lifted");
  assert.equal(parsed.active[1]?.marker, "refined");
  assert.equal(parsed.dropped[0]?.marker, "dropped");
  assert.equal(parsed.dropped[0]?.dropped, true);
});

test("parseAcceptanceCriteriaFromSpec: a grouped spec parses into one group per subsection, in document order", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  assert.deepEqual(
    parsed.groups.map((g) => g.id),
    ["FR-1", "FR-2"],
  );
  assert.deepEqual(
    parsed.groups.map((g) => g.heading),
    ["CLI add", "CLI list"],
  );
});

test("parseAcceptanceCriteriaFromSpec: each group's criteria are in document order and split active from dropped", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC_WITH_DROPPED);
  const fr1 = parsed.groups[0];
  assert.equal(fr1?.id, "FR-1");
  assert.equal(fr1?.active.length, 1);
  assert.equal(fr1?.active[0]?.cleanText, "CLI `add` creates a todo.");
  assert.equal(fr1?.dropped.length, 1);
  assert.equal(fr1?.dropped[0]?.cleanText, "CLI `add` accepts a quoted label.");
  assert.equal(fr1?.dropped[0]?.dropped, true);
  const fr2 = parsed.groups[1];
  assert.equal(fr2?.id, "FR-2");
  assert.equal(fr2?.active.length, 1);
  assert.equal(fr2?.dropped.length, 0);
});

test("parseAcceptanceCriteriaFromSpec: a subsection heading is never parsed as a criterion", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const texts = parsed.active.map((c) => c.text);
  for (const text of texts) {
    assert.doesNotMatch(text, /^FR-\d/);
  }
  assert.equal(parsed.active.length, 4);
});

test("parseAcceptanceCriteriaFromSpec: the flat view of a grouped spec is every group's active criteria in document order", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const flatFromGroups = parsed.groups.flatMap((g) => [...g.active]);
  assert.deepEqual(
    parsed.active.map((c) => c.cleanText),
    flatFromGroups.map((c) => c.cleanText),
  );
  assert.deepEqual(
    parsed.active.map((c) => c.cleanText),
    [
      'CLI `add "buy milk"` creates a todo, prints its id, persists to `.todo.json`.',
      "CLI unknown subcommand or bad args → non-zero exit, error message on stderr.",
      "CLI `list` with no todos prints nothing and exits 0.",
      "CLI `list` prints todos in insertion order.",
    ],
  );
});

test("parseAcceptanceCriteriaFromSpec: the flat view of a grouped spec equals the flat view of the same spec ungrouped", () => {
  // The same criteria, authored without subsections, must produce the same
  // flat active list — modulo the group metadata, which the ungrouped parse
  // leaves null.
  const ungrouped = parseAcceptanceCriteriaFromSpec(
    `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

- [ ] CLI \`add "buy milk"\` creates a todo, prints its id, persists to \`.todo.json\`.
- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.
- [ ] CLI \`list\` with no todos prints nothing and exits 0.
- [ ] CLI \`list\` prints todos in insertion order.
`,
  );
  const grouped = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  assert.deepEqual(
    grouped.active.map((c) => c.text),
    ungrouped.active.map((c) => c.text),
  );
  assert.deepEqual(
    grouped.active.map((c) => c.cleanText),
    ungrouped.active.map((c) => c.cleanText),
  );
  assert.deepEqual(
    grouped.active.map((c) => c.marker),
    ungrouped.active.map((c) => c.marker),
  );
});

test("parseAcceptanceCriteriaFromSpec: a grouped spec's dropped criteria keep their group", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC_WITH_DROPPED);
  assert.equal(parsed.dropped.length, 1);
  assert.equal(parsed.dropped[0]?.groupId, "FR-1");
  assert.equal(parsed.dropped[0]?.groupHeading, "CLI add");
  // The dropped criterion must not leak into the flat active list.
  assert.equal(
    parsed.active.some((c) => c.cleanText === "CLI `add` accepts a quoted label."),
    false,
  );
});

test("parseAcceptanceCriteriaFromSpec: a criterion before the first subsection belongs to no group", () => {
  // The section's leading prose and any criterion authored above the first
  // `###` heading are not in a group. They still parse into the flat list.
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

- [ ] An ungrouped criterion.

### FR-1 — CLI add

- [ ] A grouped criterion.
`);
  assert.equal(parsed.groups.length, 1);
  assert.equal(parsed.active.length, 2);
  assert.equal(parsed.active[0]?.groupId, null);
  assert.equal(parsed.active[1]?.groupId, "FR-1");
});

test("parseAcceptanceCriteriaFromSpec: a subsection heading with no trailing text yields an empty heading", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### FR-1

- [ ] A grouped criterion.
`);
  assert.equal(parsed.groups[0]?.id, "FR-1");
  assert.equal(parsed.groups[0]?.heading, "");
});

test("parseAcceptanceCriteriaFromSpec: a level-four heading does not open a group", () => {
  // Only `###` is the group level. A `####` heading is prose and must not
  // become a group, nor reset the current group.
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### FR-1 — CLI add

- [ ] A grouped criterion.

#### A nested note

- [ ] A criterion under the nested note.
`);
  assert.equal(parsed.groups.length, 1);
  assert.equal(parsed.groups[0]?.id, "FR-1");
  assert.equal(parsed.active.length, 2);
  assert.equal(parsed.active[1]?.groupId, "FR-1");
});

test("parseAcceptanceCriteriaFromSpec: a consumer resolves a group by its id", () => {
  // The consumer question ADR-0031 § 1 exists to answer: "which criteria
  // does this ticket own". The answer is the group with the ticket's
  // requirement id.
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const group = parsed.groups.find((g) => g.id === "FR-2");
  assert.ok(group !== undefined, "FR-2 must resolve to a group");
  assert.deepEqual(
    group.active.map((c) => c.cleanText),
    [
      "CLI `list` with no todos prints nothing and exits 0.",
      "CLI `list` prints todos in insertion order.",
    ],
  );
  assert.equal(group.dropped.length, 0);
  // A pointer that resolves to no group is the caller's problem to detect;
  // the parser must not invent a group for it.
  assert.equal(parsed.groups.find((g) => g.id === "FR-9"), undefined);
});

// --- GENERAL-001: the group id is normalized, not taken verbatim ------------
//
// ADR-0031 § 1: the id is the heading's leading id-shaped run. A token
// taken verbatim would spell one requirement two ways — `### FR-1 — CLI add`
// yields `FR-1` but `### FR-1: CLI add` yields `FR-1:` — and the join in
// § 2 would then fail silently onto the full-list fallback.

test("parseAcceptanceCriteriaFromSpec: every natural heading spelling yields the same group id", () => {
  const headings = [
    "### FR-1 — CLI add",
    "### FR-1 - CLI add",
    "### FR-1: CLI add",
    "### FR-1—CLI add",
  ];
  for (const heading of headings) {
    const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

${heading}

- [ ] A criterion.
`);
    assert.equal(parsed.groups.length, 1, `${heading} must open exactly one group`);
    assert.equal(parsed.groups[0]?.id, "FR-1", `${heading} must yield the id FR-1`);
    assert.equal(
      parsed.groups[0]?.heading,
      "CLI add",
      `${heading} must yield the heading text "CLI add"`,
    );
  }
});

test("parseAcceptanceCriteriaFromSpec: a ticket pointer resolves against a spec that spells the heading with a colon", () => {
  // ADR-0031 § 1 spells the requirement ids as `FR-1:`, so a spec author
  // mirroring that spelling writes `### FR-1: CLI add`. The ticket's
  // pointer is `FR-1`. If the id were taken verbatim the pointer would
  // resolve to nothing and the ticket would silently fall back to the full
  // criteria list — the defect ADR-0031 exists to remove.
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### FR-1: CLI add

- [ ] A criterion.
`);
  const pointer = "FR-1";
  const group = parsed.groups.find((g) => g.id === pointer);
  assert.ok(group !== undefined, "the ticket's pointer must resolve to a group");
  assert.equal(group.active.length, 1);
  assert.equal(group.active[0]?.cleanText, "A criterion.");
});

test("parseAcceptanceCriteriaFromSpec: markdown emphasis is stripped before the id is read", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### **FR-1** — CLI add

- [ ] A criterion.
`);
  assert.equal(parsed.groups[0]?.id, "FR-1");
  assert.equal(parsed.groups[0]?.heading, "CLI add");
});

test("parseAcceptanceCriteriaFromSpec: an underscore inside an id survives the emphasis strip", () => {
  // `_` is both an id character and a markdown emphasis character. The id
  // class admits it, so a lone `_` between word characters is an id
  // character, not emphasis — stripping it would spell `FR_1` as `FR1` and
  // break the join for a spec that uses it.
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### FR_1 — underscored id

- [ ] A criterion.
`);
  assert.equal(parsed.groups[0]?.id, "FR_1");
  assert.equal(parsed.groups[0]?.heading, "underscored id");
});

test("parseAcceptanceCriteriaFromSpec: a strong-emphasis id run is stripped", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### __FR-1__ — CLI add

- [ ] A criterion.
`);
  assert.equal(parsed.groups[0]?.id, "FR-1");
  assert.equal(parsed.groups[0]?.heading, "CLI add");
});

test("parseAcceptanceCriteriaFromSpec: a heading with no id-shaped run opens no group", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### — CLI add

- [ ] A criterion under a heading with no id.
`);
  assert.equal(parsed.groups.length, 0);
  // The criterion still parses; it simply belongs to no group.
  assert.equal(parsed.active.length, 1);
  assert.equal(parsed.active[0]?.groupId, null);
});

test("parseAcceptanceCriteriaFromSpec: a heading whose id is only emphasis characters opens no group", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### **

- [ ] A criterion.
`);
  assert.equal(parsed.groups.length, 0);
  assert.equal(parsed.active.length, 1);
});

// --- GENERAL-002: duplicate ids are not enforced ---------------------------

test("parseAcceptanceCriteriaFromSpec: two subsections with the same id yield two groups, both with that id", () => {
  // Ids are expected to be unique within a spec; the parser does not
  // enforce it. A spec that repeats an id is a spec defect, and pinning the
  // current behaviour keeps a later change to it deliberate.
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### FR-1 — CLI add

- [ ] The first FR-1 criterion.

### FR-1 — CLI add again

- [ ] The second FR-1 criterion.
`);
  assert.equal(parsed.groups.length, 2);
  assert.deepEqual(
    parsed.groups.map((g) => g.id),
    ["FR-1", "FR-1"],
  );
  // A consumer resolving by id finds the first; the second group's criteria
  // belong to no ticket.
  const first = parsed.groups.find((g) => g.id === "FR-1");
  assert.equal(first?.active[0]?.cleanText, "The first FR-1 criterion.");
  // The flat view still carries both, in document order.
  assert.deepEqual(
    parsed.active.map((c) => c.cleanText),
    ["The first FR-1 criterion.", "The second FR-1 criterion."],
  );
});

// --- GENERAL-003: every `###` in the section opens a group -----------------

test("parseAcceptanceCriteriaFromSpec: a prose `###` heading in the section opens a group", () => {
  // Every `###` in the criteria section opens a group, including a prose
  // one. The authoring contract for prose headings inside the section
  // belongs to ticket 05; the parser does not second-guess the author.
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

### FR-1 — CLI add

- [ ] A grouped criterion.

### Notes

- [ ] A criterion under a prose heading.
`);
  assert.equal(parsed.groups.length, 2);
  assert.deepEqual(
    parsed.groups.map((g) => g.id),
    ["FR-1", "Notes"],
  );
  assert.equal(parsed.groups[1]?.heading, "");
  assert.equal(parsed.active[1]?.groupId, "Notes");
});

// --- GENERAL-005: the missing-section early return ------------------------

test("parseAcceptanceCriteriaFromSpec: a spec with no criteria section yields no groups", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(`---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Problem Statement

stuff
`);
  assert.equal(parsed.groups.length, 0);
  assert.equal(parsed.active.length, 0);
  assert.equal(parsed.dropped.length, 0);
});

// --- Group pointer extraction tests ---

test("extractGroupPointerFromPreamble: extracts group id from Y-shape preamble", () => {
  const preamble = `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** FR-1

**Status:** ready-to-spec`;
  const groupId = extractGroupPointerFromPreamble(preamble);
  assert.equal(groupId, "FR-1");
});

test("extractGroupPointerFromPreamble: returns null when no Acceptance criteria: field", () => {
  const preamble = `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Status:** ready-to-spec`;
  const groupId = extractGroupPointerFromPreamble(preamble);
  assert.equal(groupId, null);
});

test("extractGroupPointerFromPreamble: handles plain form (not bolded)", () => {
  const preamble = `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

Acceptance criteria: FR-2

**Status:** ready-to-spec`;
  const groupId = extractGroupPointerFromPreamble(preamble);
  assert.equal(groupId, "FR-2");
});

test("extractGroupPointerFromPreamble: ignores malformed Acceptance criteria: lines", () => {
  const preamble = `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** 

**Status:** ready-to-spec`;
  const groupId = extractGroupPointerFromPreamble(preamble);
  assert.equal(groupId, null);
});

// --- Group-scoped checklist render tests ---

test("renderAcceptanceChecklist: groupId renders only group criteria", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: "",
    mode: "replace",
    groupId: "FR-1",
  });
  assert.equal(rendered.activeLines.length, 2);
  assert.equal(rendered.activeLines[0], "- [ ] CLI `add \"buy milk\"` creates a todo, prints its id, persists to `.todo.json`.");
  assert.equal(rendered.activeLines[1], "- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.");
  assert.equal(rendered.droppedLines.length, 0);
});

test("renderAcceptanceChecklist: invalid groupId falls back to full list", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: "",
    mode: "replace",
    groupId: "INVALID",
  });
  // Should render all active criteria (4 total)
  assert.equal(rendered.activeLines.length, 4);
});

test("renderAcceptanceChecklist: no groupId renders full list", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: "",
    mode: "replace",
  });
  assert.equal(rendered.activeLines.length, 4);
});

test("renderAcceptanceChecklist: group-scoped dropped criteria", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC_WITH_DROPPED);
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: "",
    mode: "replace",
    groupId: "FR-1",
  });
  assert.equal(rendered.activeLines.length, 1);
  assert.equal(rendered.droppedLines.length, 1);
  assert.equal(rendered.droppedLines[0], "- CLI `add` accepts a quoted label. _(dropped; see spec.md ## Source notes)_");
});

test("renderAcceptanceChecklist: append mode with group criteria", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(GROUPED_SPEC);
  const existingBody = `**What to build:** stuff

- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.
`;
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody,
    mode: "append",
    groupId: "FR-1",
  });
  // Should preserve existing item and add new ones
  assert.equal(rendered.activeLines.length, 2);
  assert.equal(rendered.activeLines[0], "- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.");
  assert.equal(rendered.activeLines[1], "- [ ] CLI `add \"buy milk\"` creates a todo, prints its id, persists to `.todo.json`.");
});

// --- Group-scoped computeAcceptanceChecklistUpdate tests ---

test("computeAcceptanceChecklistUpdate: group pointer renders only group criteria", () => {
  const ticket = {
    filePath: ".scratch/test/02-ticket.md",
    status: "ready-to-spec" as const,
    preamble: `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** FR-1

**Status:** ready-to-spec`,
    body: "",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  };
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent: GROUPED_SPEC,
    mode: "replace",
    operationId: "test-op",
    transitionId: "T06",
    groupId: "FR-1",
  });
  assert.ok(result.ok);
  // newBody is the ticket body only (not the full serialized ticket).
  assert.equal(
    result.newBody,
    "\n- [ ] CLI `add \"buy milk\"` creates a todo, prints its id, persists to `.todo.json`.\n- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.",
  );
});

test("computeAcceptanceChecklistUpdate: no pointer shows full list", () => {
  const ticket = {
    filePath: ".scratch/test/02-ticket.md",
    status: "ready-to-spec" as const,
    preamble: `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Status:** ready-to-spec`,
    body: "",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  };
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent: GROUPED_SPEC,
    mode: "replace",
    operationId: "test-op",
    transitionId: "T06",
  });
  assert.ok(result.ok);
  // Should render all 4 active criteria
  const activeCount = (result.newBody.match(/- \[ \] /g) || []).length;
  assert.equal(activeCount, 4);
});

test("computeAcceptanceChecklistUpdate: invalid pointer shows full list", () => {
  const ticket = {
    filePath: ".scratch/test/02-ticket.md",
    status: "ready-to-spec" as const,
    preamble: `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** INVALID

**Status:** ready-to-spec`,
    body: "",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  };
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent: GROUPED_SPEC,
    mode: "replace",
    operationId: "test-op",
    transitionId: "T06",
  });
  assert.ok(result.ok);
  // Should fall back to full list (4 criteria)
  const activeCount = (result.newBody.match(/- \[ \] /g) || []).length;
  assert.equal(activeCount, 4);
});

test("computeAcceptanceChecklistUpdate: append mode preserves existing + adds missing", () => {
  const ticket = {
    filePath: ".scratch/test/02-ticket.md",
    status: "ready-to-spec" as const,
    preamble: `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** FR-1

**Status:** ready-to-spec`,
    body: `**What to build:** stuff

- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.
`,
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  };
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent: GROUPED_SPEC,
    mode: "append",
    operationId: "test-op",
    transitionId: "T06",
    groupId: "FR-1",
  });
  assert.ok(result.ok);
  // Should preserve existing item and add the other one
  const activeCount = (result.newBody.match(/- \[ \] /g) || []).length;
  assert.equal(activeCount, 2);
});

test("computeAcceptanceChecklistUpdate: dropped section per-group", () => {
  const ticket = {
    filePath: ".scratch/test/02-ticket.md",
    status: "ready-to-spec" as const,
    preamble: `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** FR-1

**Status:** ready-to-spec`,
    body: "",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  };
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent: GROUPED_SPEC_WITH_DROPPED,
    mode: "replace",
    operationId: "test-op",
    transitionId: "T06",
    groupId: "FR-1",
  });
  assert.ok(result.ok);
  assert.ok(result.newBody.includes("### Dropped"));
  assert.ok(result.newBody.includes("CLI `add` accepts a quoted label."));
});

test("computeAcceptanceChecklistUpdate: ungrouped spec unchanged", () => {
  const ticket = {
    filePath: ".scratch/test/02-ticket.md",
    status: "ready-to-spec" as const,
    preamble: `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** FR-1

**Status:** ready-to-spec`,
    body: "",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  };
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent: FLAT_SPEC,
    mode: "replace",
    operationId: "test-op",
    transitionId: "T06",
    groupId: "FR-1",
  });
  assert.ok(result.ok);
  // Invalid group id should fall back to full flat list
  const activeCount = (result.newBody.match(/- \[ \] /g) || []).length;
  assert.equal(activeCount, 2);
});

test("computeAcceptanceChecklistUpdate: audit note includes group name", () => {
  const ticket = {
    filePath: ".scratch/test/02-ticket.md",
    status: "ready-to-spec" as const,
    preamble: `# 02: A ticket's checklist renders its own group's criteria

**What to build:** stuff

**Acceptance criteria:** FR-1

**Status:** ready-to-spec`,
    body: "",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  };
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent: GROUPED_SPEC,
    mode: "replace",
    operationId: "test-op",
    transitionId: "T06",
    groupId: "FR-1",
  });
  assert.ok(result.ok);
  assert.ok(result.auditEvent.reason.includes("group=FR-1"));
});
