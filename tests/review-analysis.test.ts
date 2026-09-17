import { test } from "node:test";
import assert from "node:assert/strict";

import {
  REVIEW_DIMENSIONS,
  REVIEW_SEVERITIES,
  REVIEW_RESULTS,
  blockingFindings,
  buildReviewAnalysis,
  buildReviewFinding,
  formatBlockingFindings,
  hasBlockingFindings,
  validateReviewAnalysis,
  type ReviewAnalysis,
  type ReviewFinding,
} from "../lib/review-analysis.ts";

function baseFindings(overrides: Partial<ReviewFinding> = {}): ReviewFinding[] {
  return [
    buildReviewFinding({
      finding_id: "F-1",
      dimension: "security",
      severity: "non_blocking",
      file: "src/feature.ts",
      location: "42",
      description: "the error path logs a request id",
      impact: "low; no sensitive data in the message",
      recommendation: "none required; informational",
      ...(overrides as Partial<ReviewFinding>),
    }),
  ];
}

function buildAnalysis(
  overrides: Partial<ReviewAnalysis> = {},
): ReviewAnalysis {
  return buildReviewAnalysis({
    result: "approved",
    reviewed_commit_sha: "abc1234",
    findings: [],
    reason: "reviewed the diff for ticket 07; no blocking findings",
    ...overrides,
  });
}

test("REVIEW_DIMENSIONS exposes exactly the twelve rubric dimensions", () => {
  assert.equal(REVIEW_DIMENSIONS.length, 12);
  assert.deepEqual([...REVIEW_DIMENSIONS].sort(), [
    "adr compliance",
    "correctness",
    "data safety",
    "design quality",
    "documentation",
    "maintainability",
    "migration safety",
    "observability and operability",
    "performance",
    "scope compliance",
    "security",
    "test quality",
  ]);
});

test("REVIEW_SEVERITIES exposes blocking | non_blocking | informational", () => {
  assert.deepEqual([...REVIEW_SEVERITIES].sort(), [
    "blocking",
    "informational",
    "non_blocking",
  ]);
});

test("REVIEW_RESULTS exposes the three review verdicts", () => {
  assert.deepEqual([...REVIEW_RESULTS].sort(), [
    "approved",
    "changes_requested",
    "human_decision_required",
  ]);
});

test("validateReviewAnalysis: accepts an approved analysis with non-blocking findings", () => {
  const analysis = buildAnalysis({
    findings: baseFindings(),
  });
  const r = validateReviewAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result, analysis);
});

test("validateReviewAnalysis: accepts an approved analysis with no findings", () => {
  const r = validateReviewAnalysis(buildAnalysis());
  assert.equal(r.ok, true);
});

test("validateReviewAnalysis: accepts a changes_requested analysis with a blocking finding", () => {
  const analysis = buildAnalysis({
    result: "changes_requested",
    findings: [
      buildReviewFinding({
        finding_id: "F-10",
        dimension: "correctness",
        severity: "blocking",
        file: "src/feature.ts",
        location: "22",
        description: "the boundary check is inverted",
        impact: "incorrect result for the documented input range",
        recommendation: "invert the comparison and add a regression test",
      }),
    ],
    reason: "blocking correctness defect found",
  });
  const r = validateReviewAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.result, "changes_requested");
});

test("validateReviewAnalysis: accepts a human_decision_required analysis with a non-blocking finding", () => {
  const analysis = buildAnalysis({
    result: "human_decision_required",
    findings: baseFindings({
      dimension: "scope compliance",
      description: "the diff touches a subsystem the spec does not name",
    }),
    reason: "scope question: implementation crosses into the legacy module",
  });
  const r = validateReviewAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.result, "human_decision_required");
});

test("validateReviewAnalysis: rejects approved reviews that carry blocking findings", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({
      findings: baseFindings({ severity: "blocking" }),
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("validateReviewAnalysis: rejects changes_requested reviews with no blocking findings", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({
      result: "changes_requested",
      findings: baseFindings({ severity: "non_blocking" }),
      reason: "a nit only",
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("validateReviewAnalysis: rejects human_decision_required reviews with a blocking finding", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({
      result: "human_decision_required",
      findings: baseFindings({ severity: "blocking" }),
      reason: "a blocking finding needs a human",
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("validateReviewAnalysis: rejects human_decision_required reviews with no findings", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({
      result: "human_decision_required",
      findings: [],
      reason: "suspicious without a named finding",
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("validateReviewAnalysis: rejects a non-object payload", () => {
  const r = validateReviewAnalysis("nope");
  assert.equal(r.ok, false);
});

test("validateReviewAnalysis: rejects an invalid result", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({ result: "ship-it" as ReviewAnalysis["result"] }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "result"));
});

test("validateReviewAnalysis: rejects a non-SHA reviewed_commit_sha", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({ reviewed_commit_sha: "not-a-sha" }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "reviewed_commit_sha"));
});

test("validateReviewAnalysis: rejects an empty reason", () => {
  const r = validateReviewAnalysis(buildAnalysis({ reason: "  " }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "reason"));
});

test("validateReviewAnalysis: rejects non-array findings", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({ findings: "none" as unknown as ReviewFinding[] }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("validateReviewAnalysis: rejects a finding missing a field", () => {
  const bad = baseFindings();
  delete (bad[0] as Partial<ReviewFinding>)["recommendation"];
  const r = validateReviewAnalysis(buildAnalysis({ findings: bad }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("validateReviewAnalysis: rejects a finding with an invalid dimension", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({
      findings: baseFindings({
        dimension: "vibes" as ReviewFinding["dimension"],
      }),
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("validateReviewAnalysis: rejects a finding with an invalid severity", () => {
  const r = validateReviewAnalysis(
    buildAnalysis({
      findings: baseFindings({
        severity: "fatal" as ReviewFinding["severity"],
      }),
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "findings"));
});

test("hasBlockingFindings / blockingFindings partition by severity", () => {
  const findings = [
    ...baseFindings(),
    buildReviewFinding({
      finding_id: "F-2",
      dimension: "security",
      severity: "blocking",
      file: "src/a.ts",
      location: "1",
      description: "secrets are logged",
      impact: "credential exposure",
      recommendation: "redact the payload",
    }),
  ];
  assert.equal(hasBlockingFindings(findings), true);
  assert.equal(blockingFindings(findings).length, 1);
  assert.equal(hasBlockingFindings(baseFindings()), false);
  assert.deepEqual(blockingFindings([]), []);
});

test("formatBlockingFindings lists id, dimension, file, location, and description", () => {
  const findings = [
    buildReviewFinding({
      finding_id: "F-9",
      dimension: "correctness",
      severity: "blocking",
      file: "src/feature.ts",
      location: "22",
      description: "the boundary check is inverted",
      impact: "bad results",
      recommendation: "fix it",
    }),
  ];
  const formatted = formatBlockingFindings(findings);
  assert.match(formatted, /F-9/);
  assert.match(formatted, /correctness/);
  assert.match(formatted, /src\/feature\.ts:22/);
  assert.match(formatted, /the boundary check is inverted/);
  assert.equal(formatBlockingFindings([]), "");
});

test("review_analysis round-trips through validateReviewAnalysis", () => {
  const analysis = buildAnalysis({
    result: "changes_requested",
    findings: [
      buildReviewFinding({
        finding_id: "F-1",
        dimension: "test quality",
        severity: "blocking",
        file: "tests/feature.test.ts",
        location: "5",
        description: "the suite skips the failing assertion",
        impact: "false confidence",
        recommendation: "assert on the real output",
      }),
    ],
    reason: "blocking test-quality defect",
  });
  const r = validateReviewAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result, analysis);
});