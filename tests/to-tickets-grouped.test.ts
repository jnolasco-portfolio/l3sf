import { test } from "node:test";
import assert from "node:assert/strict";

import { renderTicket } from "../lib/spec-workflow/to-tickets.ts";
import type { CandidateItem } from "../lib/spec-workflow/to-tickets.ts";

// ADR-0031 § 5: when the spec groups its criteria by requirement, the
// ticket producer cuts one ticket per group and writes the group's id as
// the ticket's pointer. When the spec has no groups, it cuts exactly as
// today from functional requirements and user stories, with no pointer.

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

- [ ] CLI \`list\` prints all todos, one per line.
- [ ] CLI \`list --completed\` filters to completed only.

`;

const UNGROUPED_SPEC = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# Test Spec

## Testable Acceptance Criteria

- [ ] CLI \`add "buy milk"\` creates a todo, prints its id, persists to \`.todo.json\`.
- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.
- [ ] CLI \`list\` prints all todos, one per line.

`;

function makeItem(title: string): CandidateItem {
  return {
    element: "functional_requirements",
    ordinal: 1,
    title,
    body: title,
  };
}

test("renderTicket: grouped spec without groupId renders all active criteria", () => {
  const ticket = renderTicket({
    nn: "01",
    feature: "test",
    specPath: "spec.md",
    item: makeItem("CLI add"),
    specContent: GROUPED_SPEC,
  });
  // No groupId → full flat list of active criteria
  assert.match(ticket, /CLI `add "buy milk"` creates a todo/);
  assert.match(ticket, /CLI unknown subcommand or bad args/);
  assert.match(ticket, /CLI `list` prints all todos/);
  assert.match(ticket, /CLI `list --completed` filters to completed only/);
});

test("renderTicket: grouped spec with groupId renders only group criteria", () => {
  const ticket = renderTicket({
    nn: "01",
    feature: "test",
    specPath: "spec.md",
    item: makeItem("FR-1"),
    specContent: GROUPED_SPEC,
    groupId: "FR-1",
  });
  // Only FR-1 criteria
  assert.match(ticket, /# 01: CLI add/);
  assert.match(ticket, /CLI `add "buy milk"` creates a todo/);
  assert.match(ticket, /CLI unknown subcommand or bad args/);
  // Not FR-2 criteria
  assert.doesNotMatch(ticket, /CLI `list` prints all todos/);
  assert.doesNotMatch(ticket, /CLI `list --completed` filters to completed only/);
});

test("renderTicket: grouped spec with groupId uses group heading as title", () => {
  const ticket = renderTicket({
    nn: "01",
    feature: "test",
    specPath: "spec.md",
    item: makeItem("FR-1"),
    specContent: GROUPED_SPEC,
    groupId: "FR-1",
  });
  assert.match(ticket, /^# 01: CLI add$/m);
  assert.match(ticket, /^\*\*What to build:\*\* CLI add$/m);
  assert.match(ticket, /^\*\*Acceptance criteria:\*\* FR-1$/m);
});

test("renderTicket: invalid groupId falls back to full list and item title", () => {
  const ticket = renderTicket({
    nn: "01",
    feature: "test",
    specPath: "spec.md",
    item: makeItem("Nonexistent"),
    specContent: GROUPED_SPEC,
    groupId: "INVALID",
  });
  assert.match(ticket, /# 01: Nonexistent/);
  assert.match(ticket, /\*\*What to build:\*\* Nonexistent/);
  // Full list fallback
  assert.match(ticket, /CLI `add "buy milk"` creates a todo/);
  assert.match(ticket, /CLI `list` prints all todos/);
});

test("renderTicket: ungrouped spec renders full list regardless of groupId", () => {
  const ticket = renderTicket({
    nn: "01",
    feature: "test",
    specPath: "spec.md",
    item: makeItem("Main"),
    specContent: UNGROUPED_SPEC,
    groupId: "FR-1",
  });
  // Ungrouped spec has no groups; falls back to full list
  assert.match(ticket, /CLI `add "buy milk"` creates a todo/);
  assert.match(ticket, /CLI unknown subcommand or bad args/);
  assert.match(ticket, /CLI `list` prints all todos/);
});

test("renderTicket: dropped criteria are excluded from the ticket checklist", () => {
  const specWithDropped = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# Test Spec

## Testable Acceptance Criteria

### FR-1 — Feature

- [ ] Active criterion.
- [ ] Dropped criterion _(dropped)_

`;
  const ticket = renderTicket({
    nn: "01",
    feature: "test",
    specPath: "spec.md",
    item: makeItem("Feature"),
    specContent: specWithDropped,
    groupId: "FR-1",
  });
  assert.match(ticket, /Active criterion/);
  // Dropped criteria should NOT be in the active checklist (renderTicket only lifts active)
  assert.doesNotMatch(ticket, /Dropped criterion/);
});

test("renderTicket: renders both FR and User Stories sections", () => {
  const ticket = renderTicket({
    nn: "01",
    feature: "test",
    specPath: "spec.md",
    item: { ...makeItem("CLI add"), element: "user_stories" },
    specContent: GROUPED_SPEC,
  });
  assert.match(ticket, /Lifted from parent spec spec.md `## User Stories`/);
});
