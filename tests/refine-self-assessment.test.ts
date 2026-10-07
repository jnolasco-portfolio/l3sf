import { test } from "node:test";
import assert from "node:assert/strict";

import { RefineAnalysisSchema } from "../lib/engine/envelope_impl/schemas.ts";
import {
  isCleanSelfAssessment,
  SELF_ASSESSMENT_SCOPE_VALUES,
  SELF_ASSESSMENT_AC_COVERAGE_VALUES,
  type RefineSelfAssessment,
} from "../lib/refine-analysis.ts";

// Refine self-assessment block (ADR-0025, ticket 02). Emitted on every T06
// output. T08 reads `isCleanSelfAssessment` to decide whether to honor
// `Policy.auto_approve_spec`.

const validSelfAssessment: RefineSelfAssessment = {
  scope: "in_scope",
  ac_coverage: "complete",
  adr_refs: ["ADR-0005", "ADR-0025"],
  glossary_terms: ["TicketState", "TICKET_STATES"],
  risks: ["refine prompt may need iteration to emit stable self-assessment"],
  risk_count: 1,
};

test("SELF_ASSESSMENT_SCOPE_VALUES lists the three documented scopes", () => {
  assert.deepEqual(
    [...SELF_ASSESSMENT_SCOPE_VALUES].sort(),
    ["in_scope", "out_of_scope", "scope_change_required"],
  );
});

test("SELF_ASSESSMENT_AC_COVERAGE_VALUES lists the three coverage levels", () => {
  assert.deepEqual(
    [...SELF_ASSESSMENT_AC_COVERAGE_VALUES].sort(),
    ["complete", "missing", "partial"],
  );
});

test("RefineAnalysisSchema accepts a valid self_assessment block", () => {
  const refine = {
    spec_path: ".scratch/auto-policy/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: [],
    self_assessment: validSelfAssessment,
  };
  assert.equal(RefineAnalysisSchema.safeParse(refine).success, true);
});

test("RefineAnalysisSchema accepts a refine analysis without self_assessment (legacy)", () => {
  const refine = {
    spec_path: ".scratch/auto-policy/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: [],
  };
  assert.equal(RefineAnalysisSchema.safeParse(refine).success, true);
});

test("RefineAnalysisSchema rejects a self_assessment with an invalid scope", () => {
  const refine = {
    spec_path: ".scratch/auto-policy/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: [],
    self_assessment: { ...validSelfAssessment, scope: "kinda_in_scope" },
  };
  assert.equal(RefineAnalysisSchema.safeParse(refine).success, false);
});

test("isCleanSelfAssessment: clean when in-scope, complete, low risk", () => {
  assert.equal(isCleanSelfAssessment(validSelfAssessment), true);
});

test("isCleanSelfAssessment: dirty when scope is out_of_scope", () => {
  const sa: RefineSelfAssessment = { ...validSelfAssessment, scope: "out_of_scope" };
  assert.equal(isCleanSelfAssessment(sa), false);
});

test("isCleanSelfAssessment: dirty when scope is scope_change_required", () => {
  const sa: RefineSelfAssessment = {
    ...validSelfAssessment,
    scope: "scope_change_required",
  };
  assert.equal(isCleanSelfAssessment(sa), false);
});

test("isCleanSelfAssessment: dirty when ac_coverage is partial", () => {
  const sa: RefineSelfAssessment = { ...validSelfAssessment, ac_coverage: "partial" };
  assert.equal(isCleanSelfAssessment(sa), false);
});

test("isCleanSelfAssessment: dirty when ac_coverage is missing", () => {
  const sa: RefineSelfAssessment = { ...validSelfAssessment, ac_coverage: "missing" };
  assert.equal(isCleanSelfAssessment(sa), false);
});

test("isCleanSelfAssessment: dirty when risk_count at or above the threshold", () => {
  const sa: RefineSelfAssessment = { ...validSelfAssessment, risk_count: 3 };
  assert.equal(isCleanSelfAssessment(sa), false);
});

test("isCleanSelfAssessment: respects an explicit threshold override", () => {
  // Semantic: `risk_count < max` is clean; `risk_count >= max` is dirty.
  // So max=6 lets risk_count=5 through (clean), but max=5 rejects it.
  const sa: RefineSelfAssessment = { ...validSelfAssessment, risk_count: 5 };
  assert.equal(isCleanSelfAssessment(sa, { maxRiskCount: 6 }), true);
  assert.equal(isCleanSelfAssessment(sa, { maxRiskCount: 5 }), false);
  assert.equal(isCleanSelfAssessment(sa, { maxRiskCount: 4 }), false);
});
