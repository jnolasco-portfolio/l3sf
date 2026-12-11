// CI subgraph — failing CI path (ticket 10). A failing test step produces
// a T14 envelope (ready-to-implement) with failure_classification = "test".
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

import { buildCiSubgraph } from "../../../lib/engine/langgraph/subgraphs/ci.ts";
import type { CiAnalysis } from "../../../lib/ci-classification.ts";
import type { CiStepDefinition as CiStepDef } from "../../../lib/ci-runner.ts";

type CiSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  ci_analysis: any;
  envelope: any;
};

const FAILING_TEST_STEP: CiStepDef = {
  name: "test-fail",
  command: "node -e \"process.exit(1)\"",
  kind: "test",
};

const FAILING_TYPECHECK_STEP: CiStepDef = {
  name: "typecheck-fail",
  command: "node -e \"process.exit(2)\"",
  kind: "static-analysis",
};

test("ci subgraph failure: failing test step routes to T14 (ready-to-implement)", async () => {
  const graph = buildCiSubgraph({ steps: [FAILING_TEST_STEP] });
  const result = await graph.invoke({
    role: "ci",
    prompt: "run ci",
    cwd: "/tmp",
    operation_id: "op-ci-failure-1",
  }) as CiSubgraphState;

  const envelope = result.envelope as any;
  assert.equal(envelope.kind, "ci");
  assert.equal(envelope.status, "failed");
  assert.equal(envelope.proposed_state, "ready-to-implement");

  const analysis = envelope.ci_analysis as CiAnalysis;
  assert.equal(analysis.result, "failed");
  assert.equal(analysis.failure_classification, "test");
  assert.ok(analysis.reason.length > 0);
  // The failing step should be recorded.
  const failingStep = analysis.steps.find((s: any) => s.name === "test-fail");
  assert.ok(failingStep, "failing step must be in the steps array");
  assert.equal(failingStep.ok, false);
  assert.equal(failingStep.exit_code, 1);
});

test("ci subgraph failure: failing static-analysis step also routes to T14", async () => {
  const graph = buildCiSubgraph({ steps: [FAILING_TYPECHECK_STEP] });
  const result = await graph.invoke({
    role: "ci",
    prompt: "run ci",
    cwd: "/tmp",
    operation_id: "op-ci-failure-2",
  }) as CiSubgraphState;

  const envelope = result.envelope as any;
  assert.equal(envelope.kind, "ci");
  assert.equal(envelope.status, "failed");

  const analysis = envelope.ci_analysis as CiAnalysis;
  assert.equal(analysis.result, "failed");
  // static-analysis is a retryable classification (T14).
  assert.equal(analysis.failure_classification, "static-analysis");
  assert.equal(envelope.proposed_state, "ready-to-implement");
});

test("ci subgraph failure: end-to-end real project with failing test", async () => {
  const repoDir = mkdtempSync(join(tmpdir(), "l3sf-ci-failure-e2e-"));
  try {
    writeFileSync(join(repoDir, "package.json"), JSON.stringify({
      name: "l3sf-ci-failure-e2e",
      version: "1.0.0",
      scripts: {
        test: "node -e \"process.exit(1)\"",
      },
    }));
    execSync("npm install --no-audit --no-fund", { cwd: repoDir, stdio: "ignore" });

    const graph = buildCiSubgraph({
      steps: [{ name: "test", command: "npm test", kind: "test" }],
    });
    const result = await graph.invoke({
      role: "ci",
      prompt: "run ci",
      cwd: repoDir,
      operation_id: "op-ci-failure-e2e",
    }) as CiSubgraphState;

    const envelope = result.envelope as any;
    assert.equal(envelope.kind, "ci");
    assert.equal(envelope.status, "failed");
    assert.equal(envelope.proposed_state, "ready-to-implement");

    const analysis = envelope.ci_analysis as CiAnalysis;
    assert.equal(analysis.result, "failed");
    assert.equal(analysis.failure_classification, "test");
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});
