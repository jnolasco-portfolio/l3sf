// `L3SF_HOME` resolution + role-prompt anchor swap (ticket 07).
//
// The engine's role-prompt lookup, `package.json` config lookup, and any
// path tied to the engine's own install must not depend on `process.cwd()`.
// The single resolved anchor is `L3SF_HOME`, computed once at engine startup
// as the directory containing `bin/l3sf.ts`, run through `realpathSync` so
// symlinked installs (E3) resolve cleanly under env-var paths and paths used
// internally by the dispatch primitive.
//
// `resolveL3sfHome()` caches the resolution for the lifetime of the process
// after the first call. Production callers always go through the cached path
// (no argument). Tests inject a fixed path via the optional argument so the
// harness env is deterministic.

import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface L3sfHomeResolution {
  raw: string;
  resolved: string;
}

let cached: L3sfHomeResolution | null = null;

export function resolveL3sfHome(override?: string): L3sfHomeResolution {
  if (override !== undefined) {
    return { raw: override, resolved: realpathSync(override) };
  }
  // Honour `L3SF_HOME` when set (test seam + scripted runs that need to
  // pin the install root without `realpath`-walking the binary path).
  // Production callers leave it unset; the import.meta.url resolution
  // below is the canonical anchor.
  const envHome = process.env["L3SF_HOME"];
  if (typeof envHome === "string" && envHome.trim().length > 0) {
    return { raw: envHome, resolved: realpathSync(envHome) };
  }
  if (cached !== null) return cached;
  // The engine resolves L3SF_HOME from `bin/l3sf.ts`'s `import.meta.url`. The
  // entry point is `<L3SF_HOME>/bin/l3sf.ts`; this module lives at
  // `<L3SF_HOME>/lib/engine/l3sf-home.ts`. We anchor on the location of the
  // engine entry by reading `<l3sf-home.ts>/../../bin/l3sf.ts` and walking one
  // directory up (since `bin/l3sf.ts`'s parent is `<L3SF_HOME>/bin`, not
  // `<L3SF_HOME>`). `realpathSync` walks symlinks so a `~/.l3sf` symlink
  // pointing at one checkout produces the canonical install path.
  const thisFile = fileURLToPath(import.meta.url);
  const l3sfTsCandidate = resolve(dirname(thisFile), "..", "..", "bin", "l3sf.ts");
  // `dirname(<L3SF_HOME>/bin/l3sf.ts)` is `<L3SF_HOME>/bin`; one more `..`
  // gives `<L3SF_HOME>`.
  const rawHome = resolve(dirname(l3sfTsCandidate), "..");
  const resolvedHome = realpathSync(rawHome);
  cached = { raw: rawHome, resolved: resolvedHome };
  return cached;
}

// Test-only: clears the cached resolution. Production code never calls this;
// the cache lives for the lifetime of the process because L3SF_HOME cannot
// change at runtime (a re-install would require restarting the engine).
export function _resetL3sfHomeCacheForTests(): void {
  cached = null;
}
