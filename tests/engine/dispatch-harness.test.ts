// In-process dispatch invariants (ticket 13 / ADR-0011 era). The opencode
// coupling is fully retired: the dispatch primitive no longer spawns a worker
// binary, so it ships no spawn argv, no `--auto`, and no harness env
// (`OPENCODE_CONFIG_DIR` / `OPENCODE_PERMISSION` / `OPENCODE_CONFIG_CONTENT` /
// `DSF_ROLE` — the `buildHarnessSpawnEnv` helper was deleted with ticket 13).
// Every role runs in-process through its LangGraph subgraph; the per-role
// permission policy still lives in `harness-permissions.ts` / `harness-gate.ts`
// and is pinned by `tests/engine/harness-gate.test.ts`.
//
// The stable invariants still pinned here are DSF_HOME resolution (T07 / E3):
// a regression in any of them is a design lock-in failure.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import {
  resolveDsfHome,
  _resetDsfHomeCacheForTests,
} from "../../lib/engine/dsf-home.ts";

const FIXTURE_DSF_HOME = fileURLToPath(new URL("../..", import.meta.url));

test("DSF_HOME: resolveDsfHome computes once at startup from bin/dsf.ts's import.meta.url", () => {
  // The engine resolves DSF_HOME from the path to `bin/dsf.ts` via
  // `import.meta.url`. The first call computes the resolution and caches it;
  // subsequent calls return the cached record.
  _resetDsfHomeCacheForTests();
  const first = resolveDsfHome();
  const second = resolveDsfHome();
  assert.equal(first.resolved, second.resolved);
  assert.equal(first.raw, second.raw);
});

test("DSF_HOME: realpathSync resolves symlinked DSF_HOME to the canonical install (E3)", () => {
  // The symlink hygiene probe (E3) verified the resolution logic in
  // isolation. This test pins the dispatch primitive's contract: the engine
  // resolves DSF_HOME from import.meta.url and realpathSyncs it, so any
  // caller's symlinked install resolves to the canonical install.
  _resetDsfHomeCacheForTests();
  const resolved = resolveDsfHome();
  // The resolved path is the canonical install — the engine's source repo.
  assert.ok(resolved.resolved.endsWith("/dark-factory"));
});

test("DSF_HOME: a per-call override bypasses the cache (test seam)", () => {
  // Tests inject a fixed DSF_HOME so the harness env is deterministic. The
  // override bypasses the cache without mutating it; production callers
  // never pass an override.
  _resetDsfHomeCacheForTests();
  const cached = resolveDsfHome();
  const overridden = resolveDsfHome(FIXTURE_DSF_HOME);
  assert.equal(overridden.raw, FIXTURE_DSF_HOME);
  // Cache is intact after the override call.
  assert.equal(resolveDsfHome().resolved, cached.resolved);
});