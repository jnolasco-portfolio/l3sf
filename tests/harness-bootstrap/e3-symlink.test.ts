// E3: `L3SF_HOME` symlink hygiene via `realpathSync`.
// The probe verifies `realpathSync` resolves a symlinked `L3SF_HOME` to the
// canonical install path. A regression where the engine walks the unresolved
// symlink is caught here. The probe uses `fs.symlinkSync` to create a real
// symlink in a temp directory, then asserts the resolved path matches.

import { mkdtempSync, symlinkSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildSymlinkProbe,
  probeSymlinkHygiene,
} from "./e3-symlink.ts";

function makeCanonicalInstall(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-e3-canonical-"));
  // The canonical install has `bin/l3sf.ts` and the agent/skill directories the
  // engine walks. The probe only checks path resolution; the file contents
  // don't matter.
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(join(dir, "bin", "l3sf.ts"), "// canonical bin/l3sf.ts\n");
  mkdirSync(join(dir, "agents"), { recursive: true });
  mkdirSync(join(dir, "skills"), { recursive: true });
  mkdirSync(join(dir, ".opencode", "agents"), { recursive: true });
  return dir;
}

test("E3: realpathSync resolves a symlinked L3SF_HOME to the canonical install", () => {
  const canonical = makeCanonicalInstall();
  const symlinkParent = mkdtempSync(join(tmpdir(), "l3sf-e3-symlink-"));
  const symlinkPath = join(symlinkParent, "l3sf-home");
  try {
    symlinkSync(canonical, symlinkPath);
    const probe = buildSymlinkProbe({
      canonicalHome: canonical,
      symlinkedHome: symlinkPath,
    });
    const result = probeSymlinkHygiene(probe);
    assert.deepEqual(result, { ok: true });
    assert.equal(probe.canonicalResolution.resolved, canonical);
    assert.equal(probe.symlinkedResolution.resolved, canonical);
  } finally {
    rmSync(symlinkParent, { recursive: true, force: true });
    rmSync(canonical, { recursive: true, force: true });
  }
});

test("E3: a canonical install resolves to itself (no symlink)", () => {
  // Sanity check: when L3SF_HOME is the canonical install path, `realpathSync`
  // returns the same path. This is the baseline the symlink case must match.
  const canonical = makeCanonicalInstall();
  try {
    const probe = buildSymlinkProbe({
      canonicalHome: canonical,
      symlinkedHome: canonical,
    });
    const result = probeSymlinkHygiene(probe);
    assert.deepEqual(result, { ok: true });
    assert.equal(probe.canonicalResolution.resolved, canonical);
  } finally {
    rmSync(canonical, { recursive: true, force: true });
  }
});

test("E3: derived paths (role-prompt, OPENCODE_CONFIG_DIR, skills) match across canonical and symlinked installs", () => {
  // The probe asserts the engine's derived paths (the role-prompt lookup, the
  // OPENCODE_CONFIG_DIR env var, the skills directory) are identical whether
  // L3SF_HOME points at the canonical install or its symlink. A regression
  // where the dispatch primitive builds env vars from the unresolved symlink
  // surfaces here — the opencode subprocess would see a different
  // OPENCODE_CONFIG_DIR than the engine's resolver.
  const canonical = makeCanonicalInstall();
  const symlinkParent = mkdtempSync(join(tmpdir(), "l3sf-e3-symlink-"));
  const symlinkPath = join(symlinkParent, "l3sf-home");
  try {
    symlinkSync(canonical, symlinkPath);
    const probe = buildSymlinkProbe({
      canonicalHome: canonical,
      symlinkedHome: symlinkPath,
    });
    assert.equal(probe.canonicalResolution.resolved, probe.symlinkedResolution.resolved);
    // The derived paths are built from the canonical resolved L3SF_HOME; both
    // installs must yield the same env var values and lookup paths.
    const canonicalRe = new RegExp(canonical.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    assert.ok(probe.derivedPaths["rolePromptAgents"] !== undefined);
    assert.ok(probe.derivedPaths["opencodeConfigDir"] !== undefined);
    assert.ok(probe.derivedPaths["skillsDir"] !== undefined);
    assert.match(probe.derivedPaths["rolePromptAgents"]!, canonicalRe);
    assert.match(probe.derivedPaths["opencodeConfigDir"]!, canonicalRe);
    assert.match(probe.derivedPaths["skillsDir"]!, canonicalRe);
  } finally {
    rmSync(symlinkParent, { recursive: true, force: true });
    rmSync(canonical, { recursive: true, force: true });
  }
});
