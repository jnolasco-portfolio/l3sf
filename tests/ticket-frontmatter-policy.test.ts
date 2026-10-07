import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseFrontmatter,
  validateFrontmatter,
  buildFrontmatter,
  asTicketPolicy,
  type TicketFrontmatter,
  type TicketPolicy,
} from "../lib/ticket-frontmatter.ts";

// Per-ticket Policy field (ADR-0025). Two booleans. Per-ticket only; a missing
// Policy is equivalent to { auto_merge: false, auto_approve_spec: false }.

test("parseFrontmatter: ticket with no Policy line yields policy=null", () => {
  const content = "Status: ready-to-implement\n\n# Title\n";
  const fm = parseFrontmatter(content);
  assert.equal(fm.policy, null);
});

test("parseFrontmatter: ticket with Policy block parses both flags as raw", () => {
  const content = `Status: ready-to-implement
Policy:
  auto_merge: true
  auto_approve_spec: false

# Title
`;
  const fm = parseFrontmatter(content);
  assert.deepEqual(fm.policy, { auto_merge: "true", auto_approve_spec: "false" });
});

test("asTicketPolicy: converts validated raw to typed shape", () => {
  const typed: TicketPolicy = asTicketPolicy({
    auto_merge: "true",
    auto_approve_spec: "false",
  });
  assert.deepEqual(typed, { auto_merge: true, auto_approve_spec: false });
});

test("validateFrontmatter: Policy with only one flag fails", () => {
  const content = `Status: ready-to-implement
Policy:
  auto_merge: true

# Title
`;
  const fm = parseFrontmatter(content);
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, false);
});

test("validateFrontmatter: Policy with non-boolean value fails", () => {
  const content = `Status: ready-to-implement
Policy:
  auto_merge: not_a_boolean
  auto_approve_spec: false

# Title
`;
  const fm = parseFrontmatter(content);
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, false);
});

test("validateFrontmatter: Policy with unknown key fails", () => {
  const content = `Status: ready-to-implement
Policy:
  auto_merge: true
  auto_approve_spec: false
  surprise: true

# Title
`;
  const fm = parseFrontmatter(content);
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, false);
});

test("validateFrontmatter: valid Policy passes", () => {
  const content = `Status: ready-to-implement
Policy:
  auto_merge: true
  auto_approve_spec: false

# Title
`;
  const fm = parseFrontmatter(content);
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, true);
});

test("buildFrontmatter: emits Policy block when typed policy passed", () => {
  const fm: TicketFrontmatter = {
    status: "ready-to-implement",
    prior_state: null,
    blocked_reason: null,
    blocked_at: null,
    evidence_sha: null,
    evidence_recorded_at: null,
    policy: null,
  };
  const out = buildFrontmatter(fm, { auto_merge: true, auto_approve_spec: false });
  assert.match(out, /Policy:/);
  assert.match(out, /auto_merge: true/);
  assert.match(out, /auto_approve_spec: false/);
});

test("buildFrontmatter: omits Policy block when not passed", () => {
  const fm: TicketFrontmatter = {
    status: "ready-to-implement",
    prior_state: null,
    blocked_reason: null,
    blocked_at: null,
    evidence_sha: null,
    evidence_recorded_at: null,
    policy: null,
  };
  const out = buildFrontmatter(fm);
  assert.doesNotMatch(out, /Policy:/);
});
