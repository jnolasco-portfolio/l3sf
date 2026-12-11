import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SPEC_ELEMENTS,
  SPEC_SECTION_HEADINGS,
  REFINEMENT_DECISIONS,
  validateRefineAnalysis,
  validateRefineApproval,
  buildRefineAnalysis,
  buildRefineApproval,
  isSpecElement,
  isRefinementDecision,
  missingSpecElements,
  type RefineAnalysis,
  type SpecElement,
} from "../lib/refine-analysis.ts";

test("SPEC_ELEMENTS lists the eighteen spec-template sections in canonical order", () => {
  assert.deepEqual([...SPEC_ELEMENTS], [
    "problem_statement",
    "proposed_solution",
    "out_of_scope",
    "user_stories",
    "functional_requirements",
    "non_functional_requirements",
    "testing_strategy",
    "testable_acceptance_criteria",
    "edge_cases",
    "error_handling_requirements",
    "external_dependencies",
    "codebase_anchors",
    "data_and_migration_considerations",
    "security_and_privacy_considerations",
    "observability_requirements",
    "rollback_considerations",
    "applicable_adrs",
    "open_questions",
  ]);
});

test("SPEC_SECTION_HEADINGS has a unique, non-empty heading for every element", () => {
  const seen = new Set<string>();
  for (const element of SPEC_ELEMENTS) {
    const heading = SPEC_SECTION_HEADINGS[element];
    assert.ok(heading.length > 0, `${element} must map to a heading`);
    assert.ok(!seen.has(heading), `${heading} must be unique`);
    seen.add(heading);
    assert.equal(heading[0], heading[0]?.toUpperCase(), "headings start uppercase");
  }
  assert.equal(Object.keys(SPEC_SECTION_HEADINGS).length, SPEC_ELEMENTS.length);
});

test("REFINEMENT_DECISIONS lists approve, request changes, and reject", () => {
  assert.deepEqual([...REFINEMENT_DECISIONS], [
    "approve_refinement",
    "request_changes",
    "reject",
  ]);
});

test("isSpecElement and isRefinementDecision are type guards", () => {
  assert.equal(isSpecElement("edge_cases"), true);
  assert.equal(isSpecElement("banana"), false);
  assert.equal(isRefinementDecision("approve_refinement"), true);
  assert.equal(isRefinementDecision("approve"), false);
});

test("validateRefineAnalysis rejects non-objects", () => {
  for (const input of [null, "x", 42, []]) {
    const result = validateRefineAnalysis(input);
    assert.equal(result.ok, false);
  }
});

test("validateRefineAnalysis rejects an empty spec_path", () => {
  const result = validateRefineAnalysis({
    spec_path: "",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: [...SPEC_ELEMENTS],
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "spec_path"));
  }
});

test("validateRefineAnalysis rejects an empty spec_version", () => {
  const result = validateRefineAnalysis({
    spec_path: ".scratch/l3sf-v0/spec.md",
    spec_version: "",
    acceptance_criteria_version: "1.0.0",
    elements: [...SPEC_ELEMENTS],
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "spec_version"));
  }
});

test("validateRefineAnalysis rejects an empty acceptance_criteria_version", () => {
  const result = validateRefineAnalysis({
    spec_path: ".scratch/l3sf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "  ",
    elements: [...SPEC_ELEMENTS],
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "acceptance_criteria_version"));
  }
});

test("validateRefineAnalysis rejects elements containing an unknown member", () => {
  const result = validateRefineAnalysis({
    spec_path: ".scratch/l3sf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: [...SPEC_ELEMENTS, "banana" as SpecElement],
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "elements"));
  }
});

test("validateRefineAnalysis rejects a non-array elements field", () => {
  const result = validateRefineAnalysis({
    spec_path: ".scratch/l3sf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: "edge_cases",
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "elements"));
  }
});

test("validateRefineAnalysis accepts a well-formed RefineAnalysis", () => {
  const analysis = {
    spec_path: ".scratch/l3sf-v0/spec.md",
    spec_version: "1.2.0",
    acceptance_criteria_version: "1.1.0",
    elements: [...SPEC_ELEMENTS],
  };
  const result = validateRefineAnalysis(analysis);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.spec_version, "1.2.0");
    assert.equal(result.result.acceptance_criteria_version, "1.1.0");
    assert.equal(result.result.elements.length, SPEC_ELEMENTS.length);
  }
});

test("missingSpecElements reports the elements absent from a list", () => {
  const full = [...SPEC_ELEMENTS];
  const partial = full.filter((e) => e !== "open_questions");
  const missing = missingSpecElements(partial);
  assert.deepEqual(missing, ["open_questions"]);
});

test("missingSpecElements is empty when every element is present", () => {
  assert.deepEqual(missingSpecElements([...SPEC_ELEMENTS]), []);
});

test("missingSpecElements reports everything on an empty list", () => {
  assert.deepEqual(missingSpecElements([]), [...SPEC_ELEMENTS]);
});

test("buildRefineAnalysis defaults constants and normalizes", () => {
  const analysis = buildRefineAnalysis({
    spec_path: ".scratch/l3sf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
  });
  assert.deepEqual(analysis.elements, [...SPEC_ELEMENTS]);
  assert.equal(analysis.spec_path, ".scratch/l3sf-v0/spec.md");
});

test("validateRefineApproval rejects non-objects", () => {
  for (const input of [null, "x", 42, []]) {
    assert.equal(validateRefineApproval(input).ok, false);
  }
});

test("validateRefineApproval rejects an out-of-union decision", () => {
  const result = validateRefineApproval({
    decision: "approve" as never,
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    rationale: "looks good",
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "decision"));
  }
});

test("validateRefineApproval accepts an empty spec_version (non-spec gates may omit it)", () => {
  // The spec-gate (T08–T10) refines envelopes that always carry spec_version
  // and acceptance_criteria_version, but the awaiting-human-decision gates
  // (T24–T27) record a ship / iterate / scope-change decision that has no
  // spec version to reference. The orchestrator's step 9d enforces the
  // non-empty rule for T08–T10; the pure validator stays permissive so the
  // human_gate envelope can carry arbitrary decisions without rejection.
  const result = validateRefineApproval({
    decision: "iterate",
    spec_version: "",
    acceptance_criteria_version: "",
    rationale: "iterate on the partial implementation",
  });
  assert.equal(result.ok, true);
});

test("validateRefineApproval accepts approve_refinement with versions recorded", () => {
  // The spec-gate (T08–T10) caller must still provide versions — verified via
  // the orchestrator's step 9d, not this pure validator.
  const result = validateRefineApproval({
    decision: "approve_refinement",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    rationale: "looks good",
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.decision, "approve_refinement");
  }
});

test("validateRefineApproval rejects an empty rationale", () => {
  const result = validateRefineApproval({
    decision: "request_changes",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    rationale: "",
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "rationale"));
  }
});

test("validateRefineApproval accepts approve_refinement with versions recorded", () => {
  const result = validateRefineApproval({
    decision: "approve_refinement",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    rationale: "approved at spec 1.0.0 / ac 1.0.0",
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.decision, "approve_refinement");
  }
});

test("buildRefineApproval produces a schema-valid block", () => {
  const approval = buildRefineApproval({
    decision: "request_changes",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    rationale: "approval criteria need more detail",
  });
  assert.equal(validateRefineApproval(approval).ok, true);
  assert.equal(approval.decision, "request_changes");
});

test("refine_analysis round-trips through its own validator", () => {
  const analysis: RefineAnalysis = {
    spec_path: ".scratch/l3sf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: [...SPEC_ELEMENTS],
  };
  const result = validateRefineAnalysis(analysis);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.result, analysis);
  }
});