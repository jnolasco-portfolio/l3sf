import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DUPLICATE_RECOMMENDED_ACTIONS,
  IMPACT_LEVELS,
  IS_DUPLICATE_VALUES,
  URGENCY_LEVELS,
  WORK_TYPES,
  buildTriageDuplicateAnalysis,
  buildTriageAnalysis,
  isRecommendedAction,
  isWorkType,
  isUrgency,
  isImpact,
  isIsDuplicate,
  validateTriageAnalysis,
  type TriageAnalysis,
  type TriageDuplicateAnalysis,
} from "../lib/triage-analysis.ts";

function makeClassification(overrides: Partial<TriageAnalysis["classification"]> = {}): TriageAnalysis["classification"] {
  return {
    work_type: "feature",
    urgency: "medium",
    impact: "medium",
    dependencies: [],
    risks: [],
    ...overrides,
  };
}

function makeDuplicate(overrides: Partial<TriageDuplicateAnalysis> = {}): TriageDuplicateAnalysis {
  return {
    is_duplicate: false,
    candidate_ticket_ids: [],
    similarity_reason: "no similar tickets found",
    recommended_action: "continue_investigation",
    ...overrides,
  };
}

function makeAnalysis(overrides: Partial<TriageAnalysis> = {}): TriageAnalysis {
  return {
    classification: overrides.classification ?? makeClassification(),
    duplicate_analysis: overrides.duplicate_analysis ?? makeDuplicate(),
    body_quote: overrides.body_quote ?? "An incoming user request is dispatched to the Triage Sub-agent",
  };
}

test("WORK_TYPES lists every work_type value used by the canonical triage vocabulary", () => {
  assert.deepEqual([...WORK_TYPES].sort(), ["bug", "chore", "docs", "feature", "refactor", "test"]);
});

test("URGENCY_LEVELS lists every urgency value used by the canonical triage vocabulary", () => {
  assert.deepEqual([...URGENCY_LEVELS].sort(), ["critical", "high", "low", "medium"]);
});

test("IMPACT_LEVELS lists every impact value used by the canonical triage vocabulary", () => {
  assert.deepEqual([...IMPACT_LEVELS].sort(), ["high", "low", "medium"]);
});

test("IS_DUPLICATE_VALUES captures true | false | uncertain", () => {
  assert.ok((IS_DUPLICATE_VALUES as readonly unknown[]).includes(true));
  assert.ok((IS_DUPLICATE_VALUES as readonly unknown[]).includes(false));
  assert.ok((IS_DUPLICATE_VALUES as readonly unknown[]).includes("uncertain"));
});

test("DUPLICATE_RECOMMENDED_ACTIONS captures link | close_as_duplicate | continue_investigation", () => {
  assert.deepEqual(
    [...DUPLICATE_RECOMMENDED_ACTIONS].sort(),
    ["close_as_duplicate", "continue_investigation", "link"],
  );
});

test("isWorkType: true for known work types, false otherwise", () => {
  for (const w of WORK_TYPES) {
    assert.equal(isWorkType(w), true, `expected '${w}' to be a work type`);
  }
  assert.equal(isWorkType("not-a-work-type"), false);
  assert.equal(isWorkType(""), false);
});

test("isUrgency: true for known urgency levels, false otherwise", () => {
  for (const u of URGENCY_LEVELS) {
    assert.equal(isUrgency(u), true);
  }
  assert.equal(isUrgency("urgent"), false);
});

test("isImpact: true for known impact levels, false otherwise", () => {
  for (const i of IMPACT_LEVELS) {
    assert.equal(isImpact(i), true);
  }
  assert.equal(isImpact("massive"), false);
});

test("isIsDuplicate: true for true | false | 'uncertain', false otherwise", () => {
  assert.equal(isIsDuplicate(true), true);
  assert.equal(isIsDuplicate(false), true);
  assert.equal(isIsDuplicate("uncertain"), true);
  assert.equal(isIsDuplicate("yes"), false);
});

test("isRecommendedAction: true for known actions, false otherwise", () => {
  for (const a of DUPLICATE_RECOMMENDED_ACTIONS) {
    assert.equal(isRecommendedAction(a), true);
  }
  assert.equal(isRecommendedAction("merge"), false);
});

test("validateTriageAnalysis: accepts a well-formed analysis", () => {
  const analysis = makeAnalysis({
    classification: makeClassification({
      work_type: "bug",
      urgency: "high",
      impact: "high",
      dependencies: ["lib/foo.ts"],
      risks: ["migration risk"],
    }),
    duplicate_analysis: makeDuplicate({
      is_duplicate: false,
      similarity_reason: "checked 12 tickets, none similar",
      recommended_action: "continue_investigation",
    }),
  });
  const result = validateTriageAnalysis(analysis);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.result.classification.work_type, "bug");
  assert.equal(result.result.duplicate_analysis.is_duplicate, false);
});

test("validateTriageAnalysis: accepts an analysis marked as a duplicate with candidate IDs", () => {
  const analysis = makeAnalysis({
    duplicate_analysis: makeDuplicate({
      is_duplicate: true,
      candidate_ticket_ids: [".scratch/l3sf-v0/issues/03-foo.md"],
      similarity_reason: "same root cause",
      recommended_action: "close_as_duplicate",
    }),
  });
  const result = validateTriageAnalysis(analysis);
  assert.equal(result.ok, true);
});

test("validateTriageAnalysis: accepts 'uncertain' duplicates", () => {
  const analysis = makeAnalysis({
    duplicate_analysis: makeDuplicate({
      is_duplicate: "uncertain",
      candidate_ticket_ids: [".scratch/l3sf-v0/issues/03-foo.md"],
      similarity_reason: "overlap on one phrase",
      recommended_action: "link",
    }),
  });
  const result = validateTriageAnalysis(analysis);
  assert.equal(result.ok, true);
});

test("validateTriageAnalysis: rejects a non-object payload", () => {
  const result = validateTriageAnalysis("not-an-object");
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "$" && /object/.test(i.message)));
});

test("validateTriageAnalysis: rejects a payload missing classification", () => {
  const result = validateTriageAnalysis({ duplicate_analysis: makeDuplicate() });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "classification"));
});

test("validateTriageAnalysis: rejects a payload missing duplicate_analysis", () => {
  const result = validateTriageAnalysis({ classification: makeClassification() });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "duplicate_analysis"));
});

test("validateTriageAnalysis: rejects an unknown work_type", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      classification: makeClassification({ work_type: "not-a-work-type" as unknown as "feature" }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "classification.work_type"));
});

test("validateTriageAnalysis: rejects an unknown urgency", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      classification: makeClassification({ urgency: "panic" as unknown as "low" }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "classification.urgency"));
});

test("validateTriageAnalysis: rejects an unknown impact", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      classification: makeClassification({ impact: "huge" as unknown as "low" }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "classification.impact"));
});

test("validateTriageAnalysis: rejects non-array dependencies", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      classification: makeClassification({ dependencies: "lib/foo.ts" as unknown as string[] }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "classification.dependencies"));
});

test("validateTriageAnalysis: rejects dependencies with non-string entries", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      classification: makeClassification({ dependencies: [42] as unknown as string[] }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "classification.dependencies"));
});

test("validateTriageAnalysis: rejects non-array risks", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      classification: makeClassification({ risks: "flaky" as unknown as string[] }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "classification.risks"));
});

test("validateTriageAnalysis: rejects unknown is_duplicate value", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      duplicate_analysis: makeDuplicate({ is_duplicate: "yes" as unknown as boolean }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "duplicate_analysis.is_duplicate"));
});

test("validateTriageAnalysis: rejects non-array candidate_ticket_ids", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      duplicate_analysis: makeDuplicate({ candidate_ticket_ids: "03-foo" as unknown as string[] }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "duplicate_analysis.candidate_ticket_ids"));
});

test("validateTriageAnalysis: rejects candidate_ticket_ids with non-string entries", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      duplicate_analysis: makeDuplicate({ candidate_ticket_ids: [42] as unknown as string[] }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "duplicate_analysis.candidate_ticket_ids"));
});

test("validateTriageAnalysis: rejects empty similarity_reason", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      duplicate_analysis: makeDuplicate({ similarity_reason: "" }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "duplicate_analysis.similarity_reason"));
});

test("validateTriageAnalysis: rejects unknown recommended_action", () => {
  const result = validateTriageAnalysis(
    makeAnalysis({
      duplicate_analysis: makeDuplicate({ recommended_action: "merge" as unknown as "link" }),
    }),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.issues.some((i) => i.path === "duplicate_analysis.recommended_action"));
});

test("buildTriageAnalysis: produces a fully populated, schema-valid analysis", () => {
  const result = buildTriageAnalysis({
    classification: {
      work_type: "refactor",
      urgency: "low",
      impact: "low",
      dependencies: ["lib/foo.ts"],
      risks: [],
    },
    duplicate_analysis: {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: "no candidates above threshold",
      recommended_action: "continue_investigation",
    },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  });
  const validated = validateTriageAnalysis(result);
  assert.equal(validated.ok, true);
});

test("buildTriageDuplicateAnalysis: defaults is_duplicate to false and recommended_action to continue_investigation", () => {
  const partial = buildTriageDuplicateAnalysis({
    similarity_reason: "no candidates found",
  });
  assert.equal(partial.is_duplicate, false);
  assert.equal(partial.recommended_action, "continue_investigation");
  assert.deepEqual(partial.candidate_ticket_ids, []);
});