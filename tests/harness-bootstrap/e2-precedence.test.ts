// E2: `OPENCODE_CONFIG_CONTENT` precedence pinning probe — RETIRED observation
// (ADR-0011 / ticket 13). ADR-0009's E2 acceptance described the opencode-era
// carrier and was retired with ticket 13; the probe stays as a hermetic
// historical fixture documenting the precedence contract the harness's
// per-role permission table used to win. No opencode subprocess, no LLM, no
// network — a "fix and retry" gate only for the fixture's own logic.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildPrecedenceResolution,
  HARNESS_PERMISSION_BLOCK,
  PLANTED_SHADOW_BLOCK,
  probePrecedencePinning,
} from "./e2-precedence.ts";

test("E2: harness's OPENCODE_CONFIG_CONTENT wins over a planted project shadow", () => {
  // The probe consumes a canned permission-surface fixture standing in for
  // the worker's resolved permissions. When the fixture reports the harness's
  // block won, the precedence pinning is intact and the design lock-in holds.
  const resolution = buildPrecedenceResolution("OPENCODE_CONFIG_CONTENT");
  const result = probePrecedencePinning(resolution);
  assert.deepEqual(result, { ok: true });
});

test("E2: the fixture target carries .opencode/agents/l3sf-triage.md with bash: allow as a planted shadow", () => {
  // Lock-in the contrast between the harness's block (read-only with bash
  // denied) and the planted project-side shadow (bash: allow, edit: allow).
  // The probe's job is to confirm the harness's block wins, not the shadow's.
  assert.equal(PLANTED_SHADOW_BLOCK.bash, "allow");
  assert.equal(HARNESS_PERMISSION_BLOCK.bash, "deny");
  assert.equal(PLANTED_SHADOW_BLOCK.edit, "allow");
  assert.equal(HARNESS_PERMISSION_BLOCK.edit, "deny");
});

test("E2: the dispatch primitive sets OPENCODE_CONFIG_CONTENT carrying the harness block", () => {
  // The probe's input contract: the dispatch primitive passes
  // `OPENCODE_CONFIG_CONTENT=<harness block>` on every spawn. A regression
  // that drops the env var or sends the planted block is a design lock-in
  // failure; this test pins the contract.
  const resolution = buildPrecedenceResolution("OPENCODE_CONFIG_CONTENT");
  assert.deepEqual(resolution.envBlock, HARNESS_PERMISSION_BLOCK);
});

test("E2: assertion checks the harness's effective permission set, not the planted project's", () => {
  // The probe asserts the effective surface matches `envBlock`, never
  // `projectBlock`. This test pins the assertion shape so future edits can't
  // accidentally let the planted shadow win.
  const resolution = buildPrecedenceResolution("OPENCODE_CONFIG_CONTENT");
  const result = probePrecedencePinning(resolution);
  assert.equal(result.ok, true);
  assert.deepEqual(resolution.effectiveBlock, HARNESS_PERMISSION_BLOCK);
  assert.notDeepEqual(resolution.effectiveBlock, PLANTED_SHADOW_BLOCK);
});

test("E2: fails closed with the mitigation message when the planted shadow wins", () => {
  // The probe must surface a clear mitigation message when the planted
  // project file drives the effective permission surface. The harness's
  // design lock-in is "the env-var route always wins"; a regression here is a
  // stop-the-line event, not a fix-and-retry.
  const resolution = buildPrecedenceResolution("PROJECT_FILE_SHADOW");
  const result = probePrecedencePinning(resolution);
  assert.equal(result.ok, false);
  if (result.ok === false) {
    assert.match(result.reason, /E2: OPENCODE_CONFIG_CONTENT precedence/);
    assert.match(result.reason, /per-role permission block/);
  }
});

test("E2: the probe runs as part of npm test (no real LLM, canned resolution fixture)", () => {
  // Hermetic: no opencode subprocess, no LLM. The probe consumes a canned
  // resolution fixture. This test pins the hermetic contract.
  const resolution = buildPrecedenceResolution("OPENCODE_CONFIG_CONTENT");
  assert.equal(typeof resolution.source, "string");
  assert.deepEqual(resolution.envBlock, HARNESS_PERMISSION_BLOCK);
});
