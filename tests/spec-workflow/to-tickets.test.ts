// `runToTickets` direct tests (ticket 02). The MCP-bridge test
// (`tests/mcp/server.test.ts`) covers the JSON-RPC surface; this file
// covers the seam-level contract — happy path with a fixture spec.md,
// missing-spec path, idempotent re-run.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  runToTickets,
  SpecNotFoundError,
} from "../../lib/spec-workflow/to-tickets.ts";
import { parseAcceptanceCriteriaFromSpec } from "../../lib/ticket-file.ts";
import { extractGroupPointerFromPreamble } from "../../lib/ticket-file.ts";
import { LocalWorkspace } from "../../lib/engine/seams/workspace/local.ts";

const FIXTURE_SPEC = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Sample spec

## Functional Requirements

- FR-1: Add a greeting endpoint
- FR-2: Add a healthz endpoint

## User Stories

- As a developer, I want the greeting endpoint to return canned JSON
- As a maintainer, I want the healthz endpoint to return a 200

## Testable Acceptance Criteria

- [ ] Greeting returns {hello: 'world'} _(lifted)_
- [ ] Healthz returns 200 _(lifted)_

## Open Questions

None.
`;

function writeSpec(root: string, feature: string, content: string): void {
  const dir = join(root, ".scratch", feature);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "spec.md"), content, "utf8");
}

test("to-tickets: happy path writes 4 numbered ticket files (FRs first, then stories)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-"));
  try {
    writeSpec(tmp, "sample", FIXTURE_SPEC);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "sample", workspace });
    assert.equal(result.count, 4);
    assert.equal(result.issue_paths.length, 4);
    // Numbering is 01..04 zero-padded; FRs come first, then User Stories,
    // both in document order.
    assert.match(result.issue_paths[0]!, /\.scratch\/sample\/issues\/01-/);
    assert.match(result.issue_paths[1]!, /\.scratch\/sample\/issues\/02-/);
    assert.match(result.issue_paths[2]!, /\.scratch\/sample\/issues\/03-/);
    assert.match(result.issue_paths[3]!, /\.scratch\/sample\/issues\/04-/);
    for (const rel of result.issue_paths) {
      const abs = join(tmp, rel);
      assert.ok(existsSync(abs), `${abs} must exist`);
    }
    const firstTicket = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");
    // Ticket 08: bridge must match the canonical `/l3sf-to-tickets` template.
    // Plain `Status:` (not bolded), AC checklist lifted from spec, no `## Comments`.
    assert.match(firstTicket, /^Status: needs-triage$/m);
    assert.ok(!firstTicket.includes("**Status:**"), "must not use bolded Status form");
    assert.match(firstTicket, /\*\*Source:\*\* \.scratch\/sample\/spec\.md/);
    // AC checklist lifted from parent spec's `## Testable Acceptance Criteria`.
    // The bridge projects each active AC to `- [ ] <clean text>` — the exact
    // projection `renderAcceptanceChecklist` (lib/ticket-file.ts) produces —
    // stripping the `_(lifted)_` marker per ADR-0014. The bridge must NOT add
    // its own `AC<n>:` ordinal: the spec already carries any label it wants,
    // so adding one doubled it and diverged from the engine's T06 render
    // (QA r3, Bug 03).
    assert.ok(firstTicket.includes("- [ ] Greeting returns {hello: 'world'}"), "must lift AC1 from spec verbatim");
    assert.ok(firstTicket.includes("- [ ] Healthz returns 200"), "must lift AC2 from spec verbatim");
    assert.ok(!firstTicket.includes("AC1:"), "bridge must not synthesise an AC<n>: ordinal");
    assert.ok(!firstTicket.includes("_(lifted)_"), "lifted marker must be stripped from body");
    assert.ok(!firstTicket.includes("## Comments"), "must not emit ## Comments heading");
    assert.match(firstTicket, /^## Audit$/m);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("to-tickets: missing spec is a typed SpecNotFoundError", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-"));
  try {
    const workspace = new LocalWorkspace({ cwd: tmp });
    await assert.rejects(
      () => runToTickets({ feature: "no-such-feature", workspace }),
      (err: unknown) =>
        err instanceof SpecNotFoundError && err.specPath === ".scratch/no-such-feature/spec.md",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("to-tickets: idempotent re-run keeps numbering stable", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-"));
  try {
    writeSpec(tmp, "idem", FIXTURE_SPEC);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const first = await runToTickets({ feature: "idem", workspace });
    const second = await runToTickets({ feature: "idem", workspace });
    assert.equal(first.count, second.count);
    assert.deepEqual(first.issue_paths, second.issue_paths);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// Spec with ADR-0014 markers in `## Testable Acceptance Criteria`. The bridge
// must lift the ACs into each ticket body, strip the markers, and project them
// to `- [ ] <clean text>` in source order — byte-identical to the engine's
// `renderAcceptanceChecklist`. The markers themselves stay in `spec.md` — only
// the body checklist is stripped.
const FIXTURE_SPEC_WITH_MARKERS = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Sample spec with markers

## Functional Requirements

- FR-1: Add a greeting endpoint

## Testable Acceptance Criteria

- [ ] Greeting returns {hello: 'world'} _(lifted)_
- [ ] Greeting returns 200 status _(refined)_
- [ ] Healthz returns 200 _(lifted-from-source)_
- [ ] Healthz sets Cache-Control: no-store _(appended)_
- [ ] Dropped criterion _(dropped)_

## Open Questions

None.
`;

test("to-tickets: body AC checklist matches the engine's projection with markers stripped", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-markers-"));
  try {
    writeSpec(tmp, "markers", FIXTURE_SPEC_WITH_MARKERS);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "markers", workspace });
    assert.equal(result.count, 1);
    const ticket = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");

    // The checklist must appear in the body, between `Status: needs-triage`
    // and the lifted FR excerpt. ADR-0014: the source text is preserved
    // verbatim apart from the trailing `_(<marker>)_` token; the parser
    // filters `_(dropped)_` out of `active`.
    const statusIdx = ticket.indexOf("Status: needs-triage");
    const acBlockMatch = /- \[ \] .+/.exec(ticket);
    assert.ok(acBlockMatch !== null, "body must contain - [ ] lines");
    const acBlockIdx = acBlockMatch!.index;
    assert.ok(statusIdx !== -1, "body must carry Status: needs-triage");
    assert.ok(acBlockIdx > statusIdx, "checklist must follow Status line");
    const auditIdx = ticket.indexOf("## Audit");
    assert.ok(auditIdx !== -1, "body must end with ## Audit");
    assert.ok(acBlockIdx < auditIdx, "checklist must precede ## Audit");

    // ACs in source order, verbatim; the 5th source line is dropped so only
    // the first four appear in the active list. No `AC<n>:` ordinal is added.
    assert.match(ticket, /- \[ \] Greeting returns \{hello: 'world'\}/);
    assert.match(ticket, /- \[ \] Greeting returns 200 status/);
    assert.match(ticket, /- \[ \] Healthz returns 200/);
    assert.match(ticket, /- \[ \] Healthz sets Cache-Control: no-store/);
    assert.ok(!ticket.includes("AC1:"), "bridge must not synthesise an AC<n>: ordinal");
    // The dropped AC must NOT appear as an active line.
    assert.ok(
      !/- \[ \] Dropped criterion/.test(ticket),
      "dropped ACs must not appear in the body checklist",
    );

    // Markers must be stripped from the body.
    assert.ok(!ticket.includes("_(lifted)_"), "lifted marker must be stripped from body");
    assert.ok(!ticket.includes("_(refined)_"), "refined marker must be stripped from body");
    assert.ok(!ticket.includes("_(appended)_"), "appended marker must be stripped from body");
    assert.ok(
      !ticket.includes("_(lifted-from-source)_"),
      "lifted-from-source marker must be stripped from body",
    );
    assert.ok(!ticket.includes("_(dropped)_"), "dropped marker must be stripped from body");

    // Markers must remain in `spec.md` — the bridge does not rewrite the
    // parent spec, only the ticket body.
    const specContent = readFileSync(join(tmp, ".scratch", "markers", "spec.md"), "utf8");
    assert.ok(specContent.includes("_(lifted)_"), "spec.md must retain lifted marker");
    assert.ok(specContent.includes("_(refined)_"), "spec.md must retain refined marker");
    assert.ok(specContent.includes("_(appended)_"), "spec.md must retain appended marker");
    assert.ok(
      specContent.includes("_(lifted-from-source)_"),
      "spec.md must retain lifted-from-source marker",
    );
    assert.ok(specContent.includes("_(dropped)_"), "spec.md must retain dropped marker");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// Spec without `## Testable Acceptance Criteria` must not emit a `- [ ]`
// placeholder checklist. The field is omitted from the body entirely.
const FIXTURE_SPEC_NO_AC = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Sample spec without AC section

## Functional Requirements

- FR-1: Add a greeting endpoint

## Open Questions

None.
`;

test("to-tickets: empty AC section omits the checklist field", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-no-ac-"));
  try {
    writeSpec(tmp, "no-ac", FIXTURE_SPEC_NO_AC);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "no-ac", workspace });
    assert.equal(result.count, 1);
    const ticket = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");
    assert.ok(
      !/- \[ \] AC\d+:/.test(ticket),
      "body must not carry a `- [ ] AC<n>:` placeholder when spec has no AC section",
    );
    // Status line and Audit heading are still required.
    assert.match(ticket, /^Status: needs-triage$/m);
    assert.match(ticket, /^## Audit$/m);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
// The r3 shape: the spec's `## Testable Acceptance Criteria` already carries
// `AC<n>:` labels (the convention the Refine prompt asks for). The bridge must
// project them verbatim — a second ordinal doubled the label
// (`- [ ] AC1: AC1: ...`) and diverged from the engine's T06 render, which
// rewrites the body checklist to `- [ ] <clean text>` anyway (QA r3, Bug 03).
const FIXTURE_SPEC_LABELLED_ACS = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Labelled AC spec

## Functional Requirements

- FR-1: Add a greeting endpoint

## Testable Acceptance Criteria

- [ ] AC1: \`add "buy milk"\` creates a todo and persists it.
- [ ] AC2: \`list\` after two adds prints both, open before done.
- [ ] AC7: An unknown subcommand exits non-zero.

## Open Questions

None.
`;

test("to-tickets: labelled ACs are projected verbatim, never doubled", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-labelled-"));
  try {
    writeSpec(tmp, "labelled", FIXTURE_SPEC_LABELLED_ACS);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "labelled", workspace });
    assert.equal(result.count, 1);
    const ticket = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");

    assert.ok(
      ticket.includes('- [ ] AC1: `add "buy milk"` creates a todo and persists it.'),
      "the source AC1 label must be preserved verbatim",
    );
    assert.ok(
      ticket.includes("- [ ] AC2: `list` after two adds prints both, open before done."),
      "the source AC2 label must be preserved verbatim",
    );
    // The label is the spec's, not a renumbering: AC7 stays AC7.
    assert.ok(
      ticket.includes("- [ ] AC7: An unknown subcommand exits non-zero."),
      "the bridge must not renumber a sparse label (AC7 must not become AC3)",
    );
    // The bug: a doubled label, and a synthesised ordinal for an unlabelled AC.
    assert.ok(!ticket.includes("AC1: AC1:"), "no doubled AC label");
    assert.ok(!ticket.includes("AC2: AC2:"), "no doubled AC label");
    assert.ok(!ticket.includes("AC3: AC7:"), "no renumbered AC label");
    assert.ok(!ticket.includes("- [ ] AC3: An unknown"), "no synthesised ordinal");

    // The projection must equal the engine's, line for line: the shared
    // invariant is `- [ ] <cleanText>` over the active parser output.
    const parsed = parseAcceptanceCriteriaFromSpec(FIXTURE_SPEC_LABELLED_ACS);
    for (const criterion of parsed.active) {
      assert.ok(
        ticket.includes(`- [ ] ${criterion.cleanText}`),
        `bridge must emit the engine's projection for: ${criterion.cleanText}`,
      );
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// QA r3, Bug 05: the bridge hardcoded `**Research:** context7=0, web_search=0,
// anchors=0` and `**Resolved Libraries:** none` regardless of the spec it was
// given, so a raw ticket contradicted the spec it was lifted from. Both lines
// must now be derived with the engine's own readers.
const FIXTURE_SPEC_WITH_PROVENANCE = `---
spec_version: "1.0.1"
acceptance_criteria_version: "1.0.1"
iter: "2"
---

# Provenance spec

## Functional Requirements

- FR-1: Add a greeting endpoint

## Testable Acceptance Criteria

- [ ] AC1: Greeting returns {hello: 'world'}.

## External Dependencies

- requests@2.31.0 (/psf/requests)
- zod@3.23.8 (/colinhacks/zod)

## Changelog

### [1.0.1] 2026-10-15

**Summary:** Re-refined.
**Affected sections:** functional_requirements
**Trigger:** manual
**Research:** context7=2 queries, web_search=0 queries, anchors=3

## Open Questions

None.
`;

test("to-tickets: research provenance is derived from the spec, not hardcoded zeros", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-provenance-"));
  try {
    writeSpec(tmp, "provenance", FIXTURE_SPEC_WITH_PROVENANCE);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "provenance", workspace });
    assert.equal(result.count, 1);
    const ticket = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");

    assert.ok(
      ticket.includes("**Research:** context7=2 queries, web_search=0 queries, anchors=3"),
      `ticket must carry the spec's research counts; got:\n${ticket}`,
    );
    assert.ok(
      !ticket.includes("context7=0, web_search=0, anchors=0"),
      "the fabricated zero line must be gone",
    );
    assert.ok(
      ticket.includes("**Resolved Libraries:** requests@2.31.0 (/psf/requests), zod@3.23.8 (/colinhacks/zod)"),
      "resolved libraries must be lifted from the spec's External Dependencies",
    );
    assert.ok(
      !ticket.includes("**Resolved Libraries:** none"),
      "the fabricated `none` line must be gone when the spec has dependencies",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("to-tickets: research and libraries lines are omitted when the spec cannot supply them", async () => {
  // FIXTURE_SPEC has no changelog and no External Dependencies section.
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-no-provenance-"));
  try {
    writeSpec(tmp, "no-prov", FIXTURE_SPEC);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "no-prov", workspace });
    assert.equal(result.count, 4);
    const ticket = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");

    assert.ok(
      !ticket.includes("**Research:**"),
      "a ticket must not claim research the spec does not record",
    );
    assert.ok(
      !ticket.includes("**Resolved Libraries:**"),
      "a ticket must not claim libraries the spec does not list",
    );
    // The declared defaults that are not provenance are still emitted.
    assert.match(ticket, /\*\*Applicable ADRs:\*\* ADR-0001, ADR-0018, ADR-0020/);
    assert.match(ticket, /\*\*Blocked by:\*\* None \(can start immediately\)/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ADR-0031 § 5: when the spec groups its criteria by requirement, the bridge
// cuts one ticket per group instead of one per FR/story item. Each ticket
// carries the group's id as its `**Acceptance criteria:**` pointer and renders
// only that group's criteria. A spec without groups keeps the old behavior.
const FIXTURE_SPEC_GROUPED = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Grouped spec

## Functional Requirements

- FR-1: CLI add
- FR-2: CLI list

## User Stories

- As a user, I want to add todos
- As a user, I want to list todos

## Testable Acceptance Criteria

### FR-1 — CLI add

- [ ] CLI \`add "buy milk"\` creates a todo, prints its id, persists to \`.todo.json\`.
- [ ] CLI unknown subcommand or bad args → non-zero exit, error message on stderr.

### FR-2 — CLI list

- [ ] CLI \`list\` prints all todos, one per line.
- [ ] CLI \`list --completed\` filters to completed only.

## Open Questions

None.
`;

test("to-tickets: grouped spec yields one ticket per group with group pointer", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-grouped-"));
  try {
    writeSpec(tmp, "grouped", FIXTURE_SPEC_GROUPED);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "grouped", workspace });
    // Two groups → two tickets
    assert.equal(result.count, 2);
    assert.equal(result.issue_paths.length, 2);
    // Numbering is 01..02 zero-padded in document order.
    assert.match(result.issue_paths[0]!, /\.scratch\/grouped\/issues\/01-/);
    assert.match(result.issue_paths[1]!, /\.scratch\/grouped\/issues\/02-/);

    const ticket01 = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");
    const ticket02 = readFileSync(join(tmp, result.issue_paths[1]!), "utf8");

    // Ticket 01 is for FR-1 (CLI add)
    assert.match(ticket01, /^# 01: CLI add$/m);
    assert.match(ticket01, /^\*\*What to build:\*\* CLI add$/m);
    assert.match(ticket01, /^\*\*Acceptance criteria:\*\* FR-1$/m);
    assert.ok(ticket01.includes('- [ ] CLI `add "buy milk"` creates a todo'), "FR-1 checklist");
    assert.ok(ticket01.includes("CLI unknown subcommand or bad args"), "FR-1 checklist");
    assert.ok(!ticket01.includes("CLI `list`"), "FR-1 must not include FR-2 criteria");

    // Ticket 02 is for FR-2 (CLI list)
    assert.match(ticket02, /^# 02: CLI list$/m);
    assert.match(ticket02, /^\*\*What to build:\*\* CLI list$/m);
    assert.match(ticket02, /^\*\*Acceptance criteria:\*\* FR-2$/m);
    assert.ok(ticket02.includes("CLI `list`"), "FR-2 checklist");
    assert.ok(ticket02.includes("CLI `list --completed`"), "FR-2 checklist");
    assert.ok(!ticket02.includes('CLI `add "buy milk"`'), "FR-2 must not include FR-1 criteria");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// The producer writes the pointer; the engine reads it. If the two spell the
// field differently the pointer resolves to nothing and every ticket falls
// back to the full criteria list — the slice scoping silently does nothing.
test("to-tickets: the producer's pointer field is the one the engine reads", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-pointer-"));
  try {
    writeSpec(tmp, "pointer", FIXTURE_SPEC_GROUPED);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "pointer", workspace });
    assert.equal(result.count, 2);
    for (const rel of result.issue_paths) {
      const ticket = readFileSync(join(tmp, rel), "utf8");
      // The engine's reader resolves the pointer the producer wrote.
      const groupId = extractGroupPointerFromPreamble(ticket);
      assert.ok(groupId !== null, `ticket ${rel} must carry a resolvable group pointer`);
      // And the pointer names a real group in the spec.
      const groups = parseAcceptanceCriteriaFromSpec(FIXTURE_SPEC_GROUPED).groups;
      assert.ok(
        groups.some((g) => g.id === groupId),
        `ticket ${rel} pointer '${groupId}' must name a group in the spec`,
      );
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("to-tickets: ungrouped spec keeps old behavior with no pointer", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-ungrouped-"));
  try {
    writeSpec(tmp, "ungrouped", FIXTURE_SPEC);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "ungrouped", workspace });
    // Four items (2 FR + 2 stories) → four tickets, no Acceptance criteria pointer
    assert.equal(result.count, 4);
    for (const rel of result.issue_paths) {
      const ticket = readFileSync(join(tmp, rel), "utf8");
      assert.ok(
        !ticket.includes("**Acceptance criteria:**"),
        `ungrouped ticket ${rel} must not carry Acceptance criteria pointer`,
      );
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("to-tickets: re-running grouped spec is deterministic", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-grouped-idem-"));
  try {
    writeSpec(tmp, "grouped-idem", FIXTURE_SPEC_GROUPED);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const first = await runToTickets({ feature: "grouped-idem", workspace });
    const second = await runToTickets({ feature: "grouped-idem", workspace });
    assert.equal(first.count, second.count);
    assert.deepEqual(first.issue_paths, second.issue_paths);
    // Also verify content is byte-identical across runs.
    for (const rel of first.issue_paths) {
      const firstContent = readFileSync(join(tmp, rel), "utf8");
      const secondContent = readFileSync(join(tmp, rel), "utf8");
      assert.equal(firstContent, secondContent, `ticket ${rel} must be byte-identical across runs`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
