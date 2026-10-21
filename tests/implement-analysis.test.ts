import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildImplementAnalysis,
  isGitSha,
  validateImplementAnalysis,
  type ImplementAnalysis,
} from "../lib/implement-analysis.ts";

test("isGitSha accepts abbreviated and full commit SHAs", () => {
  assert.equal(isGitSha("abc1234"), true);
  assert.equal(isGitSha("a".repeat(40)), true);
  assert.equal(isGitSha("9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a"), true);
});

test("isGitSha rejects non-SHA strings", () => {
  assert.equal(isGitSha(""), false);
  assert.equal(isGitSha("12345"), false);
  assert.equal(isGitSha("xyz12345"), false);
  assert.equal(isGitSha("abc1234!"), false);
  assert.equal(isGitSha(null), false);
  assert.equal(isGitSha(42), false);
});

test("validateImplementAnalysis: accepts a commit analysis for T11", () => {
  const analysis: ImplementAnalysis = {
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: ["src/index.ts"],
    tests_added: ["tests/index.test.ts"],
    known_limitations: ["retry logic is only partially covered"],
    scope_change: false,
    scope_change_reason: null,
    incomplete_reason: null,
  };
  const r = validateImplementAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result, analysis);
});

test("validateImplementAnalysis: accepts a scope-change analysis for T12", () => {
  const r = validateImplementAnalysis({
    commit_sha: null,
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: true,
    scope_change_reason: "AC-002 requires a new persistence layer outside the approved scope",
  });
  assert.equal(r.ok, true);
});

test("validateImplementAnalysis: rejects a non-object payload", () => {
  const r = validateImplementAnalysis("nope");
  assert.equal(r.ok, false);
});

test("validateImplementAnalysis: rejects an empty spec_version", () => {
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "  ",
    acceptance_criteria_version: "1.1.0",
    scope_change: false,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "spec_version"));
});

test("validateImplementAnalysis: rejects an empty acceptance_criteria_version", () => {
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "",
    scope_change: false,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_version"));
});

test("validateImplementAnalysis: rejects a commit_sha that is not SHA-shaped", () => {
  const r = validateImplementAnalysis({
    commit_sha: "not-a-sha",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    scope_change: false,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "commit_sha"));
});

test("validateImplementAnalysis: rejects a scope-change analysis that also reports a commit", () => {
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    scope_change: true,
    scope_change_reason: "needs a new data migration",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "commit_sha"));
});

test("validateImplementAnalysis: rejects a scope-change analysis without a reason", () => {
  const r = validateImplementAnalysis({
    commit_sha: null,
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    scope_change: true,
    scope_change_reason: null,
  });
  assert.equal(r.ok, false);
});

test("validateImplementAnalysis: rejects a non-scope-change analysis with a scope_change_reason", () => {
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    scope_change: false,
    scope_change_reason: "leftover rationale",
  });
  assert.equal(r.ok, false);
});

test("validateImplementAnalysis: rejects non-boolean scope_change", () => {
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    scope_change: "yes" as unknown as boolean,
  });
  assert.equal(r.ok, false);
});

test("validateImplementAnalysis: rejects non-array file/test/limitation lists", () => {
  for (const key of ["files_changed", "tests_added", "known_limitations"] as const) {
    const r = validateImplementAnalysis({
      commit_sha: "abc1234",
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.1.0",
      scope_change: false,
      [key]: "not-an-array",
    });
    assert.equal(r.ok, false, `${key} should be rejected when not an array`);
  }
});

test("validateImplementAnalysis: rejects array members that are not strings", () => {
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: ["src/index.ts", 42],
    scope_change: false,
  });
  assert.equal(r.ok, false);
});

test("buildImplementAnalysis: defaults a commit analysis and copies lists", () => {
  const a = buildImplementAnalysis({
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    commit_sha: "abc1234",
  });
  assert.equal(a.scope_change, false);
  assert.equal(a.scope_change_reason, null);
  assert.deepEqual(a.files_changed, []);
  assert.deepEqual(a.tests_added, []);
  assert.deepEqual(a.known_limitations, []);
  assert.equal(validateImplementAnalysis(a).ok, true);
});

test("buildImplementAnalysis: defaults a scope-change analysis with no commit", () => {
  const a = buildImplementAnalysis({
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    scope_change: true,
    scope_change_reason: "outside scope",
  });
  assert.equal(a.commit_sha, null);
  assert.equal(validateImplementAnalysis(a).ok, true);
});

test("implement_analysis round-trips through validateImplementAnalysis", () => {
  const a = buildImplementAnalysis({
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    commit_sha: "abc1234",
    files_changed: ["src/a.ts"],
    known_limitations: ["unresolved risk: caching invalidation"],
  });
  const r = validateImplementAnalysis(a);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result, a);
});
// --- the third state: an incomplete dispatch (ticket
// `implementation-ground-truth/02`) ---------------------------------------
//
// The schema offered exactly two states, a landed commit and a scope
// change. "The dispatch ran out of budget" is neither, so the model had to
// file it as a scope change — and a human met "approve_scope_change" for a
// ticket whose scope was never wrong.

test("validateImplementAnalysis: accepts an incomplete dispatch", () => {
  const r = validateImplementAnalysis({
    commit_sha: null,
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: ["src/server.ts"],
    tests_added: ["tests/server.test.ts"],
    known_limitations: [],
    scope_change: false,
    scope_change_reason: null,
    incomplete_reason: "tool-loop budget exhausted at 40 steps; no commit landed",
  });
  assert.equal(r.ok, true, JSON.stringify(r.ok ? {} : r.issues));
});

test("validateImplementAnalysis: an omitted incomplete_reason means 'not incomplete'", () => {
  // The field is optional on the wire: the schema defaults it to null, so a
  // model that omits it on a committed or scope-change envelope parses.
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: false,
    scope_change_reason: null,
  });
  assert.equal(r.ok, true, JSON.stringify(r.ok ? {} : r.issues));
  if (r.ok) assert.equal(r.result.incomplete_reason, null);
});

test("validateImplementAnalysis: rejects an envelope that is both a divergence and incomplete", () => {
  const r = validateImplementAnalysis({
    commit_sha: null,
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: true,
    scope_change_reason: "AC-002 requires a new persistence layer",
    incomplete_reason: "tool-loop budget exhausted",
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(
      r.issues.some((i) => i.path === "incomplete_reason"),
      `expected an incomplete_reason issue, got ${JSON.stringify(r.issues)}`,
    );
  }
});

test("validateImplementAnalysis: rejects an incomplete dispatch that claims a commit", () => {
  const r = validateImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: false,
    scope_change_reason: null,
    incomplete_reason: "tool-loop budget exhausted",
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(
      r.issues.some((i) => i.path === "commit_sha"),
      `expected a commit_sha issue, got ${JSON.stringify(r.issues)}`,
    );
  }
});

test("validateImplementAnalysis: rejects a scope change with no divergence named", () => {
  const r = validateImplementAnalysis({
    commit_sha: null,
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: true,
    scope_change_reason: null,
    incomplete_reason: null,
  });
  assert.equal(r.ok, false);
});
