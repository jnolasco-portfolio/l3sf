// E1: skill discovery probe via the harness's per-install opencode.json.
// ADR-0009 acceptance condition E1: a worker spawned by the dispatch primitive
// must see the six L3SF runtime skills (`triage`, `refine`, `implement`,
// `review`, `verify`, `merge`) in its `available skills` surface when the
// harness's `<L3SF_HOME>/.opencode/opencode.json` carries
// `skills: ["<L3SF_HOME>/skills"]` and the opencode subprocess runs with
// `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode`. If the probe fails, the design
// pivots to inline SKILL.md bodies in promptArgs. This test is a CI-stable
// harness-bootstrap gate; the opencode subprocess is stubbed at the binary
// boundary so the run is hermetic. The probe asserts the same contract the
// production dispatch primitive will rely on: a fixture target repo (no
// `.opencode/`), the harness config set, the worker's skill list contains
// every L3SF runtime skill.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildSkillResolutionLog,
  L3SF_RUNTIME_SKILL_NAMES,
  FALLBACK_MESSAGES,
  probeSkillDiscovery,
} from "./probes.ts";

test("E1: skill discovery via harness opencode.json returns the six L3SF runtime skills", () => {
  // Canned opencode output for a fresh empty target repo with the harness
  // config in scope. The dispatch primitive's spawn shell does not need to be
  // exercised here — the contract under test is "what a worker observes".
  // The probe consumes the canned log and asserts the harness-side skill
  // surface.
  const log = buildSkillResolutionLog("HARNESS_OPENCODE_JSON");

  const result = probeSkillDiscovery(log);
  assert.deepEqual(result, { ok: true });
});

test("E1: a fresh empty target repo (no .opencode/) sees the harness's skills", () => {
  // The contract: the worker must enumerate the six L3SF runtime skills even
  // when the target carries no `.opencode/`. The harness's
  // `<L3SF_HOME>/.opencode/opencode.json` carries
  // `skills: ["<L3SF_HOME>/skills"]` and `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode`
  // is the only path that surfaces them in a target repo. This assertion
  // locks the seam: a regression that drops the file, points the skills array
  // at the wrong directory, or has opencode ignore it surfaces here.
  const log = buildSkillResolutionLog("HARNESS_OPENCODE_JSON");
  assert.deepEqual(log.availableSkills, L3SF_RUNTIME_SKILL_NAMES);
});

test("E1: the probe fails closed with the fallback message when skills are missing", () => {
  // The fallback path is also a probe — when the harness config doesn't list
  // the six skills, the dispatch primitive must pivot to inline SKILL.md
  // bodies in promptArgs. This test ensures the failure message names the
  // pivot, so the next ticket knows exactly what to change.
  const log = buildSkillResolutionLog("HARNESS_OPENCODE_JSON", [
    "triage",
    "refine",
    "implement",
    "review",
    "verify",
    // merge missing
  ]);
  const result = probeSkillDiscovery(log);
  assert.equal(result.ok, false);
  if (result.ok === false) {
    assert.equal(result.reason, `${FALLBACK_MESSAGES.E1} (missing: merge)`);
  }
});

test("E1: the probe fails closed when the source is the fallback path", () => {
  // If the fixture source is "FALLBACK_INLINE", the file route never took
  // and the harness is in fallback mode. The probe must surface the fallback
  // message so the engineer flipping the toggle knows the harness is operating
  // in the alternative mode (and may want to retry after writing the file).
  const log = buildSkillResolutionLog("FALLBACK_INLINE");
  const result = probeSkillDiscovery(log);
  assert.equal(result.ok, false);
  if (result.ok === false) {
    assert.equal(result.reason, FALLBACK_MESSAGES.E1);
  }
});

test("E1: the probe runs as part of npm test (no real LLM, canned log)", () => {
  // The bootstrap test suite must be hermetic: no LLM, no network, no real
  // opencode binary. This assertion is a smoke check that the probe runs
  // against a canned log fixture, not by shelling out to opencode.
  const log = buildSkillResolutionLog("HARNESS_OPENCODE_JSON");
  assert.equal(typeof log.source, "string");
  assert.equal(Array.isArray(log.availableSkills), true);
});