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
  const tmp = mkdtempSync(join(tmpdir(), "dsf-to-tickets-"));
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
    // Ticket 08: bridge must match the canonical `/dsf-to-tickets` template.
    // Plain `Status:` (not bolded), AC checklist lifted from spec, no `## Comments`.
    assert.match(firstTicket, /^Status: needs-triage$/m);
    assert.ok(!firstTicket.includes("**Status:**"), "must not use bolded Status form");
    assert.match(firstTicket, /\*\*Source:\*\* \.scratch\/sample\/spec\.md/);
    // AC checklist lifted from parent spec's `## Testable Acceptance Criteria`.
    // The bridge projects each active AC to `- [ ] AC<ordinal>: <clean text>`,
    // stripping the `_(lifted)_` marker per ADR-0014. The source spec uses
    // `AC-1` / `AC-2` labels; the bridge projects the ordinal position
    // (1-based) without the source's hyphen, so the body line is
    // `- [ ] AC1: ...` (not `- [ ] AC-1: ...`).
    assert.ok(firstTicket.includes("- [ ] AC1: Greeting returns {hello: 'world'}"), "must lift AC1 from spec");
    assert.ok(firstTicket.includes("- [ ] AC2: Healthz returns 200"), "must lift AC2 from spec");
    assert.ok(!firstTicket.includes("_(lifted)_"), "lifted marker must be stripped from body");
    assert.ok(!firstTicket.includes("## Comments"), "must not emit ## Comments heading");
    assert.match(firstTicket, /^## Audit$/m);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("to-tickets: missing spec is a typed SpecNotFoundError", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "dsf-to-tickets-"));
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
  const tmp = mkdtempSync(join(tmpdir(), "dsf-to-tickets-"));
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
// must lift the ACs into each ticket body, strip the markers, and project
// them to `- [ ] AC<ordinal>: <clean text>` in source order. The markers
// themselves stay in `spec.md` — only the body checklist is stripped.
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

test("to-tickets: body AC checklist uses canonical AC<ordinal> form with markers stripped", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "dsf-to-tickets-markers-"));
  try {
    writeSpec(tmp, "markers", FIXTURE_SPEC_WITH_MARKERS);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runToTickets({ feature: "markers", workspace });
    assert.equal(result.count, 1);
    const ticket = readFileSync(join(tmp, result.issue_paths[0]!), "utf8");

    // The checklist must appear in the body, between `Status: needs-triage`
    // and the lifted FR excerpt. ADR-0014: ordinal is the 1-based source
    // position over `active` ACs (the parser filters `_(dropped)_` out of
    // `active`); markers are stripped; the source text is preserved
    // verbatim apart from the trailing `_(<marker>)_` token.
    const statusIdx = ticket.indexOf("Status: needs-triage");
    const acBlockMatch = /- \[ \] AC\d+: .+/.exec(ticket);
    assert.ok(acBlockMatch !== null, "body must contain - [ ] AC<n> lines");
    const acBlockIdx = acBlockMatch!.index;
    assert.ok(statusIdx !== -1, "body must carry Status: needs-triage");
    assert.ok(acBlockIdx > statusIdx, "checklist must follow Status line");
    const auditIdx = ticket.indexOf("## Audit");
    assert.ok(auditIdx !== -1, "body must end with ## Audit");
    assert.ok(acBlockIdx < auditIdx, "checklist must precede ## Audit");

    // ACs in source order; 5th source line is dropped so only AC1..AC4
    // appear in the active list.
    assert.match(ticket, /- \[ \] AC1: Greeting returns \{hello: 'world'\}/);
    assert.match(ticket, /- \[ \] AC2: Greeting returns 200 status/);
    assert.match(ticket, /- \[ \] AC3: Healthz returns 200/);
    assert.match(ticket, /- \[ \] AC4: Healthz sets Cache-Control: no-store/);
    // The dropped AC must NOT appear as an active line.
    assert.ok(
      !/- \[ \] AC\d+: Dropped criterion/.test(ticket),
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
  const tmp = mkdtempSync(join(tmpdir(), "dsf-to-tickets-no-ac-"));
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