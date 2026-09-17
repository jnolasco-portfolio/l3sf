import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CI_RESULTS,
  CI_FAILURE_CLASSIFICATIONS,
  CI_RETRY_CLASSIFICATIONS,
  CI_HUMAN_CLASSIFICATIONS,
  buildCiAnalysis,
  ciFailureTransition,
  classificationFitsTransition,
  classifyCiSteps,
  isCiFailureClassification,
  isCiResult,
  isHumanDecisionCiFailure,
  isRetryableCiFailure,
  recommendCiAnalysis,
  validateCiAnalysis,
  type CiStepResult,
} from "../lib/ci-classification.ts";

function step(overrides: Partial<CiStepResult> = {}): CiStepResult {
  return {
    name: "test",
    command: "npm run test",
    kind: "test",
    ok: true,
    exit_code: 0,
    stdout: "",
    stderr: "",
    duration_ms: 10,
    ...overrides,
  };
}

test("CI_RESULTS lists the two canonical CI results", () => {
  assert.deepEqual([...CI_RESULTS], ["passed", "failed"]);
});

test("CI_FAILURE_CLASSIFICATIONS lists the seven classification categories", () => {
  assert.deepEqual(
    [...CI_FAILURE_CLASSIFICATIONS],
    [
      "implementation",
      "test",
      "static-analysis",
      "security/compliance",
      "infrastructure",
      "dependency",
      "flaky/indeterminate",
    ],
  );
});

test("CI_RETRY_CLASSIFICATIONS are the reproducible failures an Implement pass can fix", () => {
  assert.deepEqual(
    [...CI_RETRY_CLASSIFICATIONS],
    ["implementation", "test", "static-analysis"],
  );
});

test("CI_HUMAN_CLASSIFICATIONS are the infrastructure/policy failures a human must decide", () => {
  assert.deepEqual(
    [...CI_HUMAN_CLASSIFICATIONS],
    ["security/compliance", "infrastructure", "dependency", "flaky/indeterminate"],
  );
});

test("RETRY and HUMAN classifications partition the full taxonomy", () => {
  const retry = new Set(CI_RETRY_CLASSIFICATIONS);
  const human = new Set(CI_HUMAN_CLASSIFICATIONS);
  for (const c of CI_FAILURE_CLASSIFICATIONS) {
    assert.equal(
      retry.has(c) !== human.has(c),
      true,
      `${c} must be in exactly one routing class`,
    );
  }
  assert.equal(retry.size + human.size, CI_FAILURE_CLASSIFICATIONS.length);
});

test("isCiResult and isCiFailureClassification are type guards", () => {
  assert.equal(isCiResult("passed"), true);
  assert.equal(isCiResult("failed"), true);
  assert.equal(isCiResult("flaky"), false);
  assert.equal(isCiFailureClassification("test"), true);
  assert.equal(isCiFailureClassification("flaky/indeterminate"), true);
  assert.equal(isCiFailureClassification("passed"), false);
  assert.equal(isCiFailureClassification("unknown"), false);
});

test("isRetryableCiFailure returns true for retryable categories only", () => {
  assert.equal(isRetryableCiFailure("implementation"), true);
  assert.equal(isRetryableCiFailure("test"), true);
  assert.equal(isRetryableCiFailure("static-analysis"), true);
  assert.equal(isRetryableCiFailure("infrastructure"), false);
  assert.equal(isRetryableCiFailure("dependency"), false);
});

test("isHumanDecisionCiFailure returns true for policy categories only", () => {
  assert.equal(isHumanDecisionCiFailure("infrastructure"), true);
  assert.equal(isHumanDecisionCiFailure("dependency"), true);
  assert.equal(isHumanDecisionCiFailure("security/compliance"), true);
  assert.equal(isHumanDecisionCiFailure("flaky/indeterminate"), true);
  assert.equal(isHumanDecisionCiFailure("implementation"), false);
  assert.equal(isHumanDecisionCiFailure("test"), false);
});

test("ciFailureTransition maps retryable failures to T14 and policy failures to T16", () => {
  assert.equal(ciFailureTransition("implementation"), "T14");
  assert.equal(ciFailureTransition("test"), "T14");
  assert.equal(ciFailureTransition("static-analysis"), "T14");
  assert.equal(ciFailureTransition("infrastructure"), "T16");
  assert.equal(ciFailureTransition("dependency"), "T16");
  assert.equal(ciFailureTransition("security/compliance"), "T16");
  assert.equal(ciFailureTransition("flaky/indeterminate"), "T16");
});

test("classificationFitsTransition accepts only the routing-consistent pair", () => {
  assert.equal(classificationFitsTransition("implementation", "T14"), true);
  assert.equal(classificationFitsTransition("test", "T14"), true);
  assert.equal(classificationFitsTransition("static-analysis", "T14"), true);
  assert.equal(classificationFitsTransition("infrastructure", "T14"), false);
  assert.equal(classificationFitsTransition("dependency", "T14"), false);
  assert.equal(classificationFitsTransition("infrastructure", "T16"), true);
  assert.equal(classificationFitsTransition("security/compliance", "T16"), true);
  assert.equal(classificationFitsTransition("flaky/indeterminate", "T16"), true);
  assert.equal(classificationFitsTransition("implementation", "T16"), false);
  assert.equal(classificationFitsTransition("test", "T16"), false);
  assert.equal(classificationFitsTransition("test", "T13"), false);
});

test("classifyCiSteps: all steps passing yields result passed with no classification", () => {
  const c = classifyCiSteps([step(), step({ name: "typecheck", kind: "static-analysis" })]);
  assert.equal(c.result, "passed");
  assert.equal(c.classification, null);
  assert.match(c.reason, /passed/);
});

test("classifyCiSteps: an empty step list is a policy failure (infrastructure)", () => {
  const c = classifyCiSteps([]);
  assert.equal(c.result, "failed");
  assert.equal(c.classification, "infrastructure");
  assert.match(c.reason, /no CI step/i);
});

test("classifyCiSteps: the first failing step's kind decides the classification", () => {
  const c = classifyCiSteps([
    step({ name: "typecheck", kind: "static-analysis", ok: false, exit_code: 1 }),
    step({ name: "test", kind: "test", ok: false, exit_code: 1 }),
  ]);
  assert.equal(c.result, "failed");
  assert.equal(c.classification, "static-analysis");
  assert.match(c.reason, /typecheck/);
  assert.match(c.reason, /static-analysis/);
});

test("classifyCiSteps: a failing test step is classified test", () => {
  const c = classifyCiSteps([step({ ok: false, exit_code: 1, stderr: "1 failing" })]);
  assert.equal(c.classification, "test");
});

test("classifyCiSteps: a failing install step is classified dependency", () => {
  const c = classifyCiSteps([step({ name: "install", kind: "dependency", ok: false, exit_code: 1 })]);
  assert.equal(c.classification, "dependency");
});

test("classifyCiSteps: a failing security step is classified security/compliance", () => {
  const c = classifyCiSteps([step({ name: "audit", kind: "security/compliance", ok: false, exit_code: 1 })]);
  assert.equal(c.classification, "security/compliance");
});

test("classifyCiSteps: a failing infrastructure step is classified infrastructure", () => {
  const c = classifyCiSteps([step({ name: "env", kind: "infrastructure", ok: false, exit_code: 1 })]);
  assert.equal(c.classification, "infrastructure");
});

test("classifyCiSteps: an unspawnable command is infrastructure regardless of later steps", () => {
  const c = classifyCiSteps([
    step({ name: "typecheck", kind: "static-analysis", ok: false, exit_code: null }),
    step({ ok: false, exit_code: 1 }),
  ]);
  assert.equal(c.classification, "infrastructure");
  assert.match(c.reason, /could not be spawned/i);
});

test("classifyCiSteps: a missing command (exit 127, not found) is infrastructure", () => {
  const c = classifyCiSteps([
    step({ kind: "test", ok: false, exit_code: 127, stderr: "/bin/sh: 1: nope: not found" }),
  ]);
  assert.equal(c.classification, "infrastructure");
});

test("classifyCiSteps: a flake (failed then passed on rerun) is flaky/indeterminate", () => {
  const c = classifyCiSteps(
    [step({ ok: false, exit_code: 1 })],
    { flakeDetected: true },
  );
  assert.equal(c.result, "failed");
  assert.equal(c.classification, "flaky/indeterminate");
  assert.match(c.reason, /rerun/);
});

test("validateCiAnalysis: accepts a passed analysis with a null classification", () => {
  const r = validateCiAnalysis(
    buildCiAnalysis({ result: "passed", failure_classification: null, reason: "all 1 checks passed", steps: [step()] }),
  );
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result.steps, [step()]);
});

test("validateCiAnalysis: rejects a passed analysis that also names a classification", () => {
  const r = validateCiAnalysis({ result: "passed", failure_classification: "test", reason: "ok", steps: [step()] });
  assert.equal(r.ok, false);
});

test("validateCiAnalysis: rejects a failed analysis without a classification", () => {
  const r = validateCiAnalysis({ result: "failed", failure_classification: null, reason: "nope", steps: [step({ ok: false, exit_code: 1 })] });
  assert.equal(r.ok, false);
});

test("validateCiAnalysis: rejects an unknown classification value", () => {
  const r = validateCiAnalysis({ result: "failed", failure_classification: "bogus", reason: "nope", steps: [step({ ok: false, exit_code: 1 })] });
  assert.equal(r.ok, false);
});

test("validateCiAnalysis: rejects an empty reason", () => {
  const r = validateCiAnalysis({ result: "failed", failure_classification: "test", reason: "  ", steps: [step({ ok: false, exit_code: 1 })] });
  assert.equal(r.ok, false);
});

test("validateCiAnalysis: rejects a malformed step entry", () => {
  const r = validateCiAnalysis({
    result: "failed",
    failure_classification: "test",
    reason: "one step failed",
    steps: [step({ ok: "yes" as unknown as boolean })],
  });
  assert.equal(r.ok, false);
});

test("validateCiAnalysis: rejects a non-object payload", () => {
  const r = validateCiAnalysis("nope");
  assert.equal(r.ok, false);
});

test("buildCiAnalysis: defaults a null classification and copies steps", () => {
  const a = buildCiAnalysis({ result: "failed", reason: "nope", steps: [step()] });
  assert.equal(a.failure_classification, null);
  assert.deepEqual(a.steps, [step()]);
  assert.notEqual(a.steps, [step()]);
});

test("recommendCiAnalysis: builds a schema-valid block from live step results", () => {
  const steps = [step({ ok: false, exit_code: 1 })];
  const a = recommendCiAnalysis(steps);
  assert.equal(a.result, "failed");
  assert.equal(a.failure_classification, "test");
  assert.equal(validateCiAnalysis(a).ok, true);
});