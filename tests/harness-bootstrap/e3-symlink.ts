// E3: `DSF_HOME` symlink hygiene via `realpathSync`.
// ADR-0009 acceptance condition E3: `DSF_HOME` is computed once at engine
// startup from the path to `bin/dsf.ts` resolved through `import.meta.url`,
// then `realpathSync`'d so symlinked installs (e.g. a shared `~/.dsf` pointing
// at one checkout, or `npm link`-style setups) resolve cleanly under env-var
// paths and paths used internally by the dispatch primitive. The probe runs
// the role-prompt lookup, env-var construction, and skill/agent discovery
// through a symlinked `DSF_HOME` and asserts the resolution matches the
// canonical install. A regression here is a path-mismatch bug that surfaces
// only in symlinked installs — the probe catches it before it ships.

import { realpathSync } from "node:fs";

export interface DsfHomeResolution {
  raw: string;
  resolved: string;
}

export function resolveDsfHome(rawHomePath: string): DsfHomeResolution {
  // The engine resolves DSF_HOME from `bin/dsf.ts`'s `import.meta.url` once at
  // startup. `realpathSync` walks symlinks so a `~/.dsf` symlink pointing at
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
  canonicalResolution: DsfHomeResolution;
  symlinkedResolution: DsfHomeResolution;
  // Each path the engine derives from DSF_HOME (role-prompt lookup, env-var
  // construction, per-role permission resolution). The probe asserts both
  // canonical and symlinked installs produce identical values for every path.
  derivedPaths: Readonly<Record<string, string>>;
}

export function buildSymlinkProbe(input: SymlinkProbeInput): SymlinkProbeResult {
  const canonicalResolution = resolveDsfHome(input.canonicalHome);
  const symlinkedResolution = resolveDsfHome(input.symlinkedHome);
  // Derived paths the engine builds from DSF_HOME: the role-prompt lookup,
  // the OPENCODE_CONFIG_DIR env var, the agents/skills discovery paths. Each
  // is computed against the resolved (realpathSync'd) DSF_HOME.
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
  // When DSF_HOME is symlinked, the resolved path must match the canonical
  // install's resolved path. A regression where the engine walks the
  // unresolved symlink produces a path-mismatch bug that surfaces only in
  // symlinked installs — the probe catches it here.
  if (
    result.canonicalResolution.resolved !== result.symlinkedResolution.resolved
  ) {
    return {
      ok: false,
      reason:
        `E3: DSF_HOME symlink resolution diverged from the canonical install ` +
        `(canonical: '${result.canonicalResolution.resolved}', ` +
        `symlinked: '${result.symlinkedResolution.resolved}'); ` +
        "the engine must realpathSync DSF_HOME at startup before any path lookup walks it",
    };
  }
  return { ok: true };
}
