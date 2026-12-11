import { test } from "node:test";
import assert from "node:assert/strict";

import {
  matchesDirective,
  upsertPolicyBlock,
  readCurrentPolicy,
  buildPolicyWriteEvent,
  type PolicyDirective,
} from "../lib/engine/verbs/policy.ts";
import type { ParsedTicket } from "../lib/ticket-file.ts";
import type { TicketFileEntry } from "../lib/engine/ticket-index.ts";
import type { TicketPolicy } from "../lib/ticket-frontmatter.ts";

// Bulk-verb helpers (ADR-0025, ticket 04). Tests cover the pure logic;
// the verb's I/O and CLI surface are exercised by integration tests.

const allFlagsOff: PolicyDirective = {
  feature: null,
  workType: null,
  status: null,
  urgency: null,
  impact: null,
};

function makeEntry(feature: string, nn: string, slug: string): TicketFileEntry {
  return {
    feature,
    nn,
    slug,
    relativePath: `.scratch/${feature}/issues/${nn}-${slug}.md`,
    absolutePath: `/repo/.scratch/${feature}/issues/${nn}-${slug}.md`,
  };
}

function makeTicket(overrides: Partial<ParsedTicket> = {}): ParsedTicket {
  return {
    filePath: "/repo/.scratch/auto-policy/issues/01-x.md",
    status: "ready-to-implement",
    preamble: "",
    body: "# 01: x\n",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
    policy: null,
    ...overrides,
  };
}

test("matchesDirective: matches by feature when feature is set", () => {
  const entry = makeEntry("auto-policy", "01", "x");
  const ticket = makeTicket();
  assert.equal(
    matchesDirective(ticket, entry, { ...allFlagsOff, feature: "auto-policy" }),
    true,
  );
  assert.equal(
    matchesDirective(ticket, entry, { ...allFlagsOff, feature: "other" }),
    false,
  );
});

test("matchesDirective: matches by status when status is set", () => {
  const entry = makeEntry("auto-policy", "01", "x");
  const ticket = makeTicket({ status: "ready-to-merge" });
  assert.equal(
    matchesDirective(ticket, entry, {
      ...allFlagsOff,
      feature: "auto-policy",
      status: "ready-to-merge",
    }),
    true,
  );
  assert.equal(
    matchesDirective(ticket, entry, {
      ...allFlagsOff,
      feature: "auto-policy",
      status: "ready-to-implement",
    }),
    false,
  );
});

test("matchesDirective: empty directive matches anything", () => {
  const entry = makeEntry("auto-policy", "01", "x");
  const ticket = makeTicket();
  assert.equal(matchesDirective(ticket, entry, allFlagsOff), true);
});

test("matchesDirective: rejects when LLM-driven matcher fields are set (v1 limitation)", () => {
  // The LLM-driven matchers (workType/urgency/impact) require a structured
  // source we don't have in v1. A non-null value refuses to match so a
  // user can't accidentally target a ticket that doesn't carry the field.
  const entry = makeEntry("auto-policy", "01", "x");
  const ticket = makeTicket();
  assert.equal(
    matchesDirective(ticket, entry, { ...allFlagsOff, workType: "feature" }),
    false,
  );
});

test("upsertPolicyBlock: inserts a Policy: block when the body has none", () => {
  const body = "# 01: x\n\n**What to build:**\n";
  const policy: TicketPolicy = { auto_merge: true, auto_approve_spec: false };
  const updated = upsertPolicyBlock(body, policy);
  assert.match(updated, /^Policy:\n  auto_merge: true\n  auto_approve_spec: false\n/);
  assert.match(updated, /# 01: x/);
});

test("upsertPolicyBlock: replaces an existing Policy: block", () => {
  const body = `Policy:
  auto_merge: false
  auto_approve_spec: false

# 01: x
`;
  const policy: TicketPolicy = { auto_merge: true, auto_approve_spec: true };
  const updated = upsertPolicyBlock(body, policy);
  // Exactly one Policy: header.
  const headerCount = (updated.match(/^Policy:/gm) ?? []).length;
  assert.equal(headerCount, 1);
  assert.match(updated, /  auto_merge: true/);
  assert.match(updated, /  auto_approve_spec: true/);
  assert.doesNotMatch(updated, /  auto_merge: false\n  auto_approve_spec: false/);
});

test("readCurrentPolicy: returns null when the body has no Policy: block", () => {
  const body = "# 01: x\n";
  assert.equal(readCurrentPolicy("/path", body), null);
});

test("readCurrentPolicy: returns the typed policy when the body has a valid Policy: block", () => {
  const body = `Policy:
  auto_merge: true
  auto_approve_spec: false

# 01: x
`;
  assert.deepEqual(readCurrentPolicy("/path", body), {
    auto_merge: true,
    auto_approve_spec: false,
  });
});

test("readCurrentPolicy: returns null when the Policy: block is malformed", () => {
  const body = `Policy:
  auto_merge: not_a_boolean
  auto_approve_spec: false

# 01: x
`;
  assert.equal(readCurrentPolicy("/path", body), null);
});

test("buildPolicyWriteEvent: produces a policy_write event with directive + policy in the reason", () => {
  const event = buildPolicyWriteEvent(
    ".scratch/auto-policy/issues/01-x.md",
    { ...allFlagsOff, feature: "auto-policy", status: "ready-to-merge" },
    { auto_merge: true, auto_approve_spec: false },
    "2026-10-06T20:30:00Z",
    "op-policy-apply-001",
  );
  assert.equal(event.event_type, "policy_write");
  assert.equal(event.actor_id, "l3sf-policy-verb");
  assert.equal(event.ticket_id, ".scratch/auto-policy/issues/01-x.md");
  assert.match(event.reason, /feature=auto-policy/);
  assert.match(event.reason, /status=ready-to-merge/);
  assert.match(event.reason, /auto_merge:true/);
});

test("buildPolicyWriteEvent: encodes a cleared policy as policy=<cleared>", () => {
  const event = buildPolicyWriteEvent(
    ".scratch/auto-policy/issues/01-x.md",
    { ...allFlagsOff, feature: "auto-policy" },
    null,
    "2026-10-06T20:30:00Z",
    "op-policy-remove-001",
  );
  assert.match(event.reason, /policy=<cleared>/);
});
