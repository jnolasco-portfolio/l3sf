import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseFrontmatter,
  validateFrontmatter,
  buildFrontmatter,
} from "../lib/ticket-frontmatter.ts";

test("parseFrontmatter: extracts status from minimal ticket", () => {
  const content = "Status: needs-triage\n\n# Title\n";
  const fm = parseFrontmatter(content);
  assert.equal(fm.status, "needs-triage");
  assert.equal(fm.prior_state, null);
  assert.equal(fm.blocked_reason, null);
  assert.equal(fm.blocked_at, null);
  assert.equal(fm.evidence_sha, null);
  assert.equal(fm.evidence_recorded_at, null);
});

test("parseFrontmatter: parses blocked ticket with all fields", () => {
  const content = `Status: blocked
Prior-State: ready-for-ci
Blocked-Reason: Infrastructure failure
Blocked-At: 2026-09-26T10:00:00Z

# Title
`;
  const fm = parseFrontmatter(content);
  assert.equal(fm.status, "blocked");
  assert.equal(fm.prior_state, "ready-for-ci");
  assert.equal(fm.blocked_reason, "Infrastructure failure");
  assert.equal(fm.blocked_at, "2026-09-26T10:00:00Z");
});

test("parseFrontmatter: parses ticket with evidence fields", () => {
  const content = `Status: ready-for-review
Evidence-Sha: abc1234567890abcdef1234567890abcdef1234
Evidence-Recorded-At: 2026-09-26T09:00:00Z

# Title
`;
  const fm = parseFrontmatter(content);
  assert.equal(fm.status, "ready-for-review");
  assert.equal(fm.evidence_sha, "abc1234567890abcdef1234567890abcdef1234");
  assert.equal(fm.evidence_recorded_at, "2026-09-26T09:00:00Z");
});

test("validateFrontmatter: accepts a valid needs-triage ticket", () => {
  const fm = { status: "needs-triage" };
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, true);
});

test("validateFrontmatter: rejects blocked without prior_state", () => {
  const fm = { status: "blocked" };
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.includes("prior_state")));
  }
});

test("validateFrontmatter: rejects blocked without blocked_reason", () => {
  const fm = { status: "blocked", prior_state: "ready-to-spec" };
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.includes("blocked_reason")));
  }
});

test("validateFrontmatter: rejects blocked without blocked_at", () => {
  const fm = {
    status: "blocked",
    prior_state: "ready-to-spec",
    blocked_reason: "External blocker",
  };
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.includes("blocked_at")));
  }
});

test("validateFrontmatter: accepts blocked with all required fields", () => {
  const fm = {
    status: "blocked",
    prior_state: "ready-to-spec",
    blocked_reason: "External blocker",
    blocked_at: "2026-09-26T10:00:00Z",
  };
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, true);
});

test("validateFrontmatter: rejects invalid evidence_sha", () => {
  const fm = {
    status: "ready-for-review",
    evidence_sha: "not-a-sha",
    evidence_recorded_at: "2026-09-26T10:00:00Z",
  };
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.includes("evidence_sha")));
  }
});

test("validateFrontmatter: accepts valid evidence fields with valid SHA length", () => {
  const fm = {
    status: "ready-for-review",
    evidence_sha: "abc1234567890abcdef1234567890abcdef12345",
    evidence_recorded_at: "2026-09-26T10:00:00Z",
  };
  assert.equal(fm.evidence_sha.length, 40);
  const result = validateFrontmatter(fm);
  assert.equal(result.ok, true);
});

test("buildFrontmatter: serializes a blocked ticket correctly", () => {
  const fm = {
    status: "blocked",
    prior_state: "ready-for-ci",
    blocked_reason: "CI infrastructure failure",
    blocked_at: "2026-09-26T10:00:00Z",
  };
  const result = buildFrontmatter(fm);
  assert.ok(result.includes("Status: blocked"));
  assert.ok(result.includes("Prior-State: ready-for-ci"));
  assert.ok(result.includes("Blocked-Reason: CI infrastructure failure"));
  assert.ok(result.includes("Blocked-At: 2026-09-26T10:00:00Z"));
});

test("buildFrontmatter: omits null fields", () => {
  const fm = { status: "needs-triage" };
  const result = buildFrontmatter(fm);
  assert.equal(result.trim(), "Status: needs-triage");
  assert.ok(!result.includes("Prior-State"));
  assert.ok(!result.includes("Blocked-Reason"));
});

test("round-trip: parse -> build -> parse yields same result", () => {
  const original = {
    status: "blocked",
    prior_state: "ready-to-spec",
    blocked_reason: "External blocker",
    blocked_at: "2026-09-26T10:00:00Z",
    evidence_sha: "abc1234567890abcdef1234567890abcdef1234",
    evidence_recorded_at: "2026-09-26T09:00:00Z",
  };
  const built = buildFrontmatter(original);
  const parsed = parseFrontmatter(built);
  assert.equal(parsed.status, original.status);
  assert.equal(parsed.prior_state, original.prior_state);
  assert.equal(parsed.blocked_reason, original.blocked_reason);
  assert.equal(parsed.blocked_at, original.blocked_at);
  assert.equal(parsed.evidence_sha, original.evidence_sha);
  assert.equal(parsed.evidence_recorded_at, original.evidence_recorded_at);
});
