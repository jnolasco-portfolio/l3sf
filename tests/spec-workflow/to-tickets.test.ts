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

- AC-1: Greeting returns {hello: 'world'}
- AC-2: Healthz returns 200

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
    assert.ok(firstTicket.includes("- [ ] AC-1: Greeting returns {hello: 'world'}"), "must lift AC-1 from spec");
    assert.ok(firstTicket.includes("- [ ] AC-2: Healthz returns 200"), "must lift AC-2 from spec");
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