// Regression pin for the dispatch CI-import path bug (qa-e2e-2026-10-15-r2,
// ticket 01 / bug 03).
//
// `lib/engine/dispatch.ts:runCiSubgraph` dynamically imports
// `readPackageScripts` and `ciStepsFromPackage` from `lib/ci-runner.ts`.
// The path must resolve one level up from `lib/engine/` (i.e. `../ci-runner.ts`).
// A prior sweep shipped the path as `"../../ci-runner.ts"` — that resolves to
// the repo root and crashes every CI dispatch with `Cannot find module .../
// dark-factory/ci-runner.ts` (the QA sweep hit this at T13). The fix was
// applied locally during the sweep; this pin asserts the fix is committed and
// that the import surface (`readPackageScripts`, `ciStepsFromPackage`) and the
// wired subgraph behaviour (one step against a fixture `package.json`, no-op
// for a target with no `package.json`) are preserved.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runAgent } from "../../lib/engine/dispatch.ts";
import {
  ciStepsFromPackage,
  readPackageScripts,
} from "../../lib/ci-runner.ts";
import { buildCiSubgraph } from "../../lib/engine/langgraph/subgraphs/ci.ts";

const DISPATCH_PATH = fileURLToPath(
  new URL("../../lib/engine/dispatch.ts", import.meta.url),
);
const CI_RUNNER_PATH = fileURLToPath(
  new URL("../../lib/ci-runner.ts", import.meta.url),
);

// --- (a) The relative path the dispatcher uses resolves to lib/ci-runner.ts ---

test("dispatch.runCiSubgraph: dynamic-import path resolves to lib/ci-runner.ts", () => {
  // Source-of-truth pin: read `dispatch.ts` and assert the dynamic import
  // uses the correct relative path. A future regression to "../../ci-runner.ts"
  // (the bug) is caught here without needing to spawn the subgraph.
  const source = readFileSync(DISPATCH_PATH, "utf8");

  const importCall = source.match(
    /await\s+import\(\s*(["'])([^"']+ci-runner[^"']*)\1\s*\)/,
  );
  assert.ok(
    importCall !== null,
    `dispatch.ts must dynamically import ci-runner; got no match in source`,
  );
  const usedPath = importCall[2];
  assert.equal(
    usedPath,
    "../ci-runner.ts",
    `dispatch.ts must import "../ci-runner.ts"; got "${usedPath}". ` +
      `The historical bug shipped "../../ci-runner.ts", which resolves to the ` +
      `repo root and crashes every CI dispatch.`,
  );

  // And: the path, resolved from `lib/engine/dispatch.ts`, lands on the
  // extant `lib/ci-runner.ts` file.
  const dispatchDir = dirname(DISPATCH_PATH);
  const resolved = resolve(dispatchDir, usedPath);
  assert.equal(
    resolved,
    CI_RUNNER_PATH,
    `"${usedPath}" from ${dispatchDir} must resolve to ${CI_RUNNER_PATH}`,
  );
});

test("dispatch: importing dispatch.ts does not throw (the import path is correct on disk)", async () => {
  // Belt-and-braces: importing the dispatch module must not raise. A wrong
  // relative path would surface as a `Cannot find module` from any static
  // import; the dynamic import is exercised by runCiSubgraph itself, which
  // this test does not invoke directly (see below for the wired-behaviour
  // pin), but the module loading the import surface must be clean.
  await assert.doesNotReject(async () => {
    // Re-import to force module-init side effects; the dispatch module
    // already loaded above, so this just exercises `runAgent` is callable.
    assert.equal(typeof runAgent, "function");
  });
});

// --- (b) The two named exports are callable functions ------------------------

test("lib/ci-runner.ts: readPackageScripts and ciStepsFromPackage are callable functions", () => {
  assert.equal(
    typeof readPackageScripts,
    "function",
    "readPackageScripts must be exported as a function",
  );
  assert.equal(
    typeof ciStepsFromPackage,
    "function",
    "ciStepsFromPackage must be exported as a function",
  );
});

// --- (c) Wired behaviour: a target with npm test builds a one-step subgraph ---

test("dispatch.runCiSubgraph: fixture package.json with `test` script builds a one-step subgraph", async () => {
  // Mirror the wiring runCiSubgraph performs: readPackageScripts →
  // ciStepsFromPackage → buildCiSubgraph. The bug was that the first hop
  // crashed; with the fix, the recipe is derived from the fixture and the
  // subgraph has one step (not the empty-recipe no-op path).
  const repoDir = mkdtempSync(join(tmpdir(), "dsf-dispatch-ci-import-"));
  try {
    writeFileSync(
      join(repoDir, "package.json"),
      JSON.stringify({
        name: "dsf-dispatch-ci-import-fixture",
        version: "1.0.0",
        scripts: {
          test: "node -e \"console.log('ok')\"",
        },
      }),
      "utf8",
    );

    const scripts = await readPackageScripts(repoDir);
    assert.notEqual(
      scripts,
      null,
      "readPackageScripts must return the scripts object for a valid package.json",
    );
    const steps = ciStepsFromPackage(scripts!);
    assert.equal(steps.length, 1, "fixture with only `test` should yield one step");
    assert.equal(steps[0]?.name, "test");
    assert.equal(steps[0]?.command, "npm run test");
    assert.equal(steps[0]?.kind, "test");

    // And: the subgraph built from this recipe runs cleanly against the
    // fixture and emits an envelope (proves the full pipeline is wired).
    const graph = buildCiSubgraph({ cwd: repoDir, steps });
    const result = await graph.invoke({
      role: "ci",
      prompt: "run ci",
      cwd: repoDir,
      operation_id: "op-dispatch-ci-import-1",
    }) as { envelope: unknown };
    assert.notStrictEqual(
      result.envelope,
      null,
      "subgraph must produce an envelope (the fix unblocks T13)",
    );
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

// --- (d) Empty-recipe no-op: no package.json (or no scripts) stays a no-op ----

test("dispatch.runCiSubgraph: target with no package.json keeps the empty-recipe no-op", async () => {
  // The Bug 04 fix wired the recipe derivation; the documented no-op for a
  // target without `package.json` (or without scripts) is the empty-recipe
  // path (zero steps, envelope with reason "no recipe: ..."). This test
  // pins that the import path stays correct when the read returns null.
  const repoDir = mkdtempSync(join(tmpdir(), "dsf-dispatch-ci-import-empty-"));
  try {
    const scripts = await readPackageScripts(repoDir);
    assert.equal(
      scripts,
      null,
      "readPackageScripts on a directory without package.json must return null",
    );

    // The wiring the dispatch performs: scripts === null → steps = [].
    const steps = scripts === null ? [] : ciStepsFromPackage(scripts);
    assert.equal(steps.length, 0, "empty recipe must have zero steps");

    // The subgraph built with zero steps still produces an envelope — the
    // classify node synthesises a "no recipe" CiAnalysis so T13 stays
    // reachable (proposed_state: ready-for-review). No import crash.
    const graph = buildCiSubgraph({ cwd: repoDir, steps });
    const result = await graph.invoke({
      role: "ci",
      prompt: "run ci",
      cwd: repoDir,
      operation_id: "op-dispatch-ci-import-empty",
    }) as { envelope: { ci_analysis: { result: string; reason: string; steps: unknown[] } } | null };
    assert.notStrictEqual(result.envelope, null);
    const envelope = result.envelope!;
    assert.equal(envelope.ci_analysis.result, "passed");
    assert.match(envelope.ci_analysis.reason, /no recipe/);
    assert.equal(envelope.ci_analysis.steps.length, 0);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("dispatch.runCiSubgraph: target with package.json but no scripts keeps the empty-recipe no-op", async () => {
  // Same as above, but for a `package.json` that omits `scripts`. The
  // function returns null (see lib/ci-runner.ts:readPackageScripts), the
  // dispatch falls through to the documented no-op.
  const repoDir = mkdtempSync(join(tmpdir(), "dsf-dispatch-ci-import-noscripts-"));
  try {
    writeFileSync(
      join(repoDir, "package.json"),
      JSON.stringify({
        name: "dsf-dispatch-ci-import-no-scripts",
        version: "1.0.0",
      }),
      "utf8",
    );

    const scripts = await readPackageScripts(repoDir);
    assert.equal(
      scripts,
      null,
      "readPackageScripts on a package.json without scripts must return null",
    );

    const steps = scripts === null ? [] : ciStepsFromPackage(scripts);
    assert.equal(steps.length, 0, "empty recipe must have zero steps");
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});