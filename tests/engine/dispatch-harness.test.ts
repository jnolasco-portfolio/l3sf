// In-process dispatch invariants (ticket 13 / ADR-0011 era). The opencode
// coupling is fully retired: the dispatch primitive no longer spawns a worker
// binary, so it ships no spawn argv, no `--auto`, and no harness env
// (`OPENCODE_CONFIG_DIR` / `OPENCODE_PERMISSION` / `OPENCODE_CONFIG_CONTENT` /
// `L3SF_ROLE` — the `buildHarnessSpawnEnv` helper was deleted with ticket 13).
// Every role runs in-process through its LangGraph subgraph; the per-role
// permission policy still lives in `harness-permissions.ts` / `harness-gate.ts`
// and is pinned by `tests/engine/harness-gate.test.ts`.
//
// The stable invariants still pinned here are L3SF_HOME resolution (T07 / E3):
// a regression in any of them is a design lock-in failure.

import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  resolveL3sfHome,
  _resetL3sfHomeCacheForTests,
} from "../../lib/engine/l3sf-home.ts";

const FIXTURE_L3SF_HOME = fileURLToPath(new URL("../..", import.meta.url));

test("L3SF_HOME: resolveL3sfHome computes once at startup from bin/l3sf.ts's import.meta.url", () => {
  // The engine resolves L3SF_HOME from the path to `bin/l3sf.ts` via
  // `import.meta.url`. The first call computes the resolution and caches it;
  // subsequent calls return the cached record.
  _resetL3sfHomeCacheForTests();
  const first = resolveL3sfHome();
  const second = resolveL3sfHome();
  assert.equal(first.resolved, second.resolved);
  assert.equal(first.raw, second.raw);
});

test("L3SF_HOME: realpathSync resolves symlinked L3SF_HOME to the canonical install (E3)", () => {
  // The symlink hygiene probe (E3) verified the resolution logic in
  // isolation. This test pins the dispatch primitive's contract: the engine
  // resolves L3SF_HOME from import.meta.url and realpathSyncs it, so any
  // caller's symlinked install resolves to the canonical install.
  _resetL3sfHomeCacheForTests();
  const resolved = resolveL3sfHome();
  // The resolved path is the canonical install — the realpath of the source
  // repo, independent of the name of the directory it happens to be checked
  // out under.
  assert.equal(resolved.resolved, realpathSync(FIXTURE_L3SF_HOME));
});

test("L3SF_HOME: a per-call override bypasses the cache (test seam)", () => {
  // Tests inject a fixed L3SF_HOME so the harness env is deterministic. The
  // override bypasses the cache without mutating it; production callers
  // never pass an override.
  _resetL3sfHomeCacheForTests();
  const cached = resolveL3sfHome();
  const overridden = resolveL3sfHome(FIXTURE_L3SF_HOME);
  assert.equal(overridden.raw, FIXTURE_L3SF_HOME);
  // Cache is intact after the override call.
  assert.equal(resolveL3sfHome().resolved, cached.resolved);
});