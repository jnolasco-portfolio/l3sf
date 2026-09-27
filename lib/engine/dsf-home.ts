// `DSF_HOME` resolution + role-prompt anchor swap (ticket 07).
//
// The engine's role-prompt lookup, `package.json` config lookup, and any
// path tied to the engine's own install must not depend on `process.cwd()`.
// The single resolved anchor is `DSF_HOME`, computed once at engine startup
// as the directory containing `bin/dsf.ts`, run through `realpathSync` so
// symlinked installs (E3) resolve cleanly under env-var paths and paths used
// internally by the dispatch primitive.
//
// `resolveDsfHome()` caches the resolution for the lifetime of the process
// after the first call. Production callers always go through the cached path
// (no argument). Tests inject a fixed path via the optional argument so the
// harness env is deterministic.

import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface DsfHomeResolution {
  raw: string;
  resolved: string;
}

let cached: DsfHomeResolution | null = null;

export function resolveDsfHome(override?: string): DsfHomeResolution {
  if (override !== undefined) {
    return { raw: override, resolved: realpathSync(override) };
  }
  // Honour `DSF_HOME` when set (test seam + scripted runs that need to
  // pin the install root without `realpath`-walking the binary path).
  // Production callers leave it unset; the import.meta.url resolution
  // below is the canonical anchor.
  const envHome = process.env["DSF_HOME"];
  if (typeof envHome === "string" && envHome.trim().length > 0) {
    return { raw: envHome, resolved: realpathSync(envHome) };
  }
  if (cached !== null) return cached;
  // The engine resolves DSF_HOME from `bin/dsf.ts`'s `import.meta.url`. The
  // entry point is `<DSF_HOME>/bin/dsf.ts`; this module lives at
  // `<DSF_HOME>/lib/engine/dsf-home.ts`. We anchor on the location of the
  // engine entry by reading `<dsf-home.ts>/../../bin/dsf.ts` and walking one
  // directory up (since `bin/dsf.ts`'s parent is `<DSF_HOME>/bin`, not
  // `<DSF_HOME>`). `realpathSync` walks symlinks so a `~/.dsf` symlink
  // pointing at one checkout produces the canonical install path.
  const thisFile = fileURLToPath(import.meta.url);
  const dsfTsCandidate = resolve(dirname(thisFile), "..", "..", "bin", "dsf.ts");
  // `dirname(<DSF_HOME>/bin/dsf.ts)` is `<DSF_HOME>/bin`; one more `..`
  // gives `<DSF_HOME>`.
  const rawHome = resolve(dirname(dsfTsCandidate), "..");
  const resolvedHome = realpathSync(rawHome);
  cached = { raw: rawHome, resolved: resolvedHome };
  return cached;
}

// Test-only: clears the cached resolution. Production code never calls this;
// the cache lives for the lifetime of the process because DSF_HOME cannot
// change at runtime (a re-install would require restarting the engine).
export function _resetDsfHomeCacheForTests(): void {
  cached = null;
}
