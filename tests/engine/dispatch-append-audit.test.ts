// The `append_audit` tool is bound to the ticket the dispatch is about
// (ticket `implement-tool-surface/04`).
//
// The tool and the binding were both right, and the dispatch verb did not
// pass the ticket. The measurement run against the todo-app's FR-3 ticket
// found it: the role called `append_audit`, got "not bound to a ticket in
// this dispatch context", and recorded its note in the commit message
// instead.
//
// The tool's own write is pinned at the bridge, which is where it runs
// (`tests/mcp/role-scope.test.ts`: "append_audit writes the role's note into
// the ticket"). This file keeps the verb-level link: the dispatch hands the
// agent the ticket, so the bridge can bind the tool to it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatchUnderLock } from "../../lib/engine/verbs/dispatch.ts";

const MINIMAL_TICKET = `Status: ready-to-implement

# Some ticket title

Body content here.

## Audit
`;

const IMPLEMENT_ENVELOPE = {
  operation_id: "op-append-audit",
  ticket_id: ".scratch/feature/issues/01-x.md",
  agent: "l3sf-implement",
  status: "succeeded",
  proposed_state: "ready-for-ci",
  current_state_observed: "ready-to-implement",
  reason: "implemented the feature",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-10-20T00:00:00Z",
  kind: "implement",
  implement_analysis: {
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: false,
    scope_change_reason: null,
    incomplete_reason: null,
  },
};

// The verb-level link. The tool and the primitive's binding were both
// right; the dispatch verb did not hand the ticket to the primitive, so
// the tool reported "not bound to a ticket in this dispatch context" and
// the role recorded its note in the commit message instead. A test that
// drives the primitive directly cannot catch that — the verb is the thing
// that has to pass the ticket.
test("implement dispatch verb: the agent is given the ticket the dispatch is about", async () => {
  const root = mkdtempSync(join(tmpdir(), "l3sf-append-audit-verb-"));
  try {
    const ticketPath = join(root, ".scratch", "feature", "issues", "01-x.md");
    mkdirSync(join(root, ".scratch", "feature", "issues"), { recursive: true });
    writeFileSync(ticketPath, MINIMAL_TICKET, "utf8");

    const seen: Array<string | null | undefined> = [];
    await dispatchUnderLock({
      ticketPath,
      feature: "feature",
      cwd: root,
      l3sfHomeOverride: root,
      runAgentOverride: async (input) => {
        seen.push(input.ticketPath);
        return IMPLEMENT_ENVELOPE as never;
      },
    });
    assert.equal(seen.length, 1, "the agent must have been dispatched");
    assert.equal(
      seen[0],
      ticketPath,
      "the dispatch must hand the agent the ticket it is about, so `append_audit` is bound to it",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
