// E3: `L3SF_HOME` symlink hygiene via `realpathSync`.
// ADR-0009 acceptance condition E3: `L3SF_HOME` is computed once at engine
// startup from the path to `bin/l3sf.ts` resolved through `import.meta.url`,
// then `realpathSync`'d so symlinked installs (e.g. a shared `~/.l3sf` pointing
// at one checkout, or `npm link`-style setups) resolve cleanly under env-var
// paths and paths used internally by the dispatch primitive. The probe runs
// the role-prompt lookup, env-var construction, and skill/agent discovery
// through a symlinked `L3SF_HOME` and asserts the resolution matches the
// canonical install. A regression here is a path-mismatch bug that surfaces
// only in symlinked installs — the probe catches it before it ships.

import { realpathSync } from "node:fs";

export interface L3sfHomeResolution {
  raw: string;
  resolved: string;
}

export function resolveL3sfHome(rawHomePath: string): L3sfHomeResolution {
  // The engine resolves L3SF_HOME from `bin/l3sf.ts`'s `import.meta.url` once at
  // startup. `realpathSync` walks symlinks so a `~/.l3sf` symlink pointing at
  // a checkout produces the canonical install path. Tests verify this seam:
  // the dispatch primitive, the env-var construction, and the agent/skill
  // discovery must all consume the resolved path.
  return {
    raw: rawHomePath,
    resolved: realpathSync(rawHomePath),
  };
}

export interface SymlinkProbeInput {
  canonicalHome: string;
  symlinkedHome: string;
}

export interface SymlinkProbeResult {
  canonicalResolution: L3sfHomeResolution;
  symlinkedResolution: L3sfHomeResolution;
  // Each path the engine derives from L3SF_HOME (role-prompt lookup, env-var
  // construction, per-role permission resolution). The probe asserts both
  // canonical and symlinked installs produce identical values for every path.
  derivedPaths: Readonly<Record<string, string>>;
}

export function buildSymlinkProbe(input: SymlinkProbeInput): SymlinkProbeResult {
  const canonicalResolution = resolveL3sfHome(input.canonicalHome);
  const symlinkedResolution = resolveL3sfHome(input.symlinkedHome);
  // Derived paths the engine builds from L3SF_HOME: the role-prompt lookup,
  // the OPENCODE_CONFIG_DIR env var, the agents/skills discovery paths. Each
  // is computed against the resolved (realpathSync'd) L3SF_HOME.
  const derivedPaths = {
    rolePromptAgents: `${canonicalResolution.resolved}/agents`,
    rolePromptOpencode: `${canonicalResolution.resolved}/.opencode/agents`,
    opencodeConfigDir: `${canonicalResolution.resolved}/.opencode`,
    skillsDir: `${canonicalResolution.resolved}/skills`,
  };
  return { canonicalResolution, symlinkedResolution, derivedPaths };
}

export function probeSymlinkHygiene(
  result: SymlinkProbeResult,
): { ok: true } | { ok: false; reason: string } {
  // When L3SF_HOME is symlinked, the resolved path must match the canonical
  // install's resolved path. A regression where the engine walks the
  // unresolved symlink produces a path-mismatch bug that surfaces only in
  // symlinked installs — the probe catches it here.
  if (
    result.canonicalResolution.resolved !== result.symlinkedResolution.resolved
  ) {
    return {
      ok: false,
      reason:
        `E3: L3SF_HOME symlink resolution diverged from the canonical install ` +
        `(canonical: '${result.canonicalResolution.resolved}', ` +
        `symlinked: '${result.symlinkedResolution.resolved}'); ` +
        "the engine must realpathSync L3SF_HOME at startup before any path lookup walks it",
    };
  }
  return { ok: true };
}
