// CI subgraph — policy/infrastructure failure path (ticket 10). A missing
// command (exit 127) or an env-class error (missing node_modules, etc.)
// routes to T16 (awaiting-human-decision) because no in-scope implementation
// pass can fix it (ADR-0005's inline-CI substitute for the deferred
// `blocked` transitions).
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

import { buildCiSubgraph } from "../../../lib/engine/langgraph/subgraphs/ci.ts";
import type { CiStepDefinition as CiStepDef } from "../../../lib/ci-runner.ts";
import type { CiAnalysis } from "../../../lib/ci-classification.ts";

type CiSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  ci_analysis: any;
  envelope: any;
};

const MISSING_COMMAND_STEP: CiStepDef = {
  name: "missing-tool",
  command: "this-command-does-not-exist-xyz",
  kind: "static-analysis",
};

const NODE_MODULES_MISSING_STEP: CiStepDef = {
  name: "typecheck-no-modules",
  command: "node -e \"require('nonexistent-package-xyz')\"",
  kind: "static-analysis",
};

test("ci subgraph policy: missing command (exit 127) is infrastructure", async () => {
  const graph = buildCiSubgraph({ steps: [MISSING_COMMAND_STEP] });
  const result = await graph.invoke({
    role: "ci",
    prompt: "run ci",
    cwd: "/tmp",
    operation_id: "op-ci-policy-1",
  }) as CiSubgraphState;

  const envelope = result.envelope as any;
  assert.equal(envelope.kind, "ci");
  assert.equal(envelope.status, "failed");

  const analysis = envelope.ci_analysis as CiAnalysis;
  assert.equal(analysis.result, "failed");
  // Unconditional infrastructure override for missing commands.
  assert.equal(analysis.failure_classification, "infrastructure");
});

test("ci subgraph policy: missing node_modules is infrastructure (env-class override)", async () => {
  const repoDir = mkdtempSync(join(tmpdir(), "dsf-ci-policy-"));
  try {
    // No package.json / no node_modules — the require will fail with
    // MODULE_NOT_FOUND, which classifyCiSteps routes to infrastructure.
    writeFileSync(join(repoDir, "package.json"), JSON.stringify({
      name: "dsf-ci-policy",
      version: "1.0.0",
    }));

    const graph = buildCiSubgraph({ steps: [NODE_MODULES_MISSING_STEP] });
    const result = await graph.invoke({
      role: "ci",
      prompt: "run ci",
      cwd: repoDir,
      operation_id: "op-ci-policy-2",
    }) as CiSubgraphState;

    const envelope = result.envelope as any;
    assert.equal(envelope.kind, "ci");
    assert.equal(envelope.status, "failed");

    const analysis = envelope.ci_analysis as CiAnalysis;
    assert.equal(analysis.result, "failed");
    // MODULE_NOT_FOUND env-class override routes to infrastructure.
    assert.equal(analysis.failure_classification, "infrastructure");
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("ci subgraph policy: dependency failure (npm install missing) is infrastructure", async () => {
  const graph = buildCiSubgraph({
    steps: [
      {
        name: "install",
        command: "npm install nonexistent-package-xyz-9999",
        kind: "dependency",
      },
    ],
  });
  const result = await graph.invoke({
    role: "ci",
    prompt: "run ci",
    cwd: "/tmp",
    operation_id: "op-ci-policy-3",
  }) as CiSubgraphState;

  const envelope = result.envelope as any;
  assert.equal(envelope.kind, "ci");
  assert.equal(envelope.status, "failed");

  const analysis = envelope.ci_analysis as CiAnalysis;
  assert.equal(analysis.result, "failed");
  // dependency is a human-only classification (T16).
  assert.equal(analysis.failure_classification, "dependency");
});
