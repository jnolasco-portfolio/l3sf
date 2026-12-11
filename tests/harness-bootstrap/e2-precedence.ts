// E2: `OPENCODE_CONFIG_CONTENT` precedence pinning probe — RETIRED observation
// (ADR-0011 / ticket 13). ADR-0009's E2 acceptance (the engine's per-spawn
// `OPENCODE_CONFIG_CONTENT` overriding planted project-side
// `.opencode/agents/l3sf-*.md`) described the opencode-era carrier, which
// ticket 13 deleted: the engine no longer spawns a worker binary and ships no
// OPENCODE_* env. The probe is kept as a hermetic historical fixture (no
// opencode subprocess, no LLM, no network) that still documents the
// precedence contract the harness's permission tables used to enforce; the
// per-role policy itself now lives in `harness-permissions.ts` /
// `harness-gate.ts` and is pinned by `tests/engine/harness-gate.test.ts`.

export type PermissionSurface = Readonly<Record<string, "allow" | "deny" | "ask">>;

export const HARNESS_PERMISSION_BLOCK: PermissionSurface = {
  read: "allow",
  glob: "allow",
  grep: "allow",
  bash: "deny",
  edit: "deny",
  write: "deny",
  task: "deny",
  webfetch: "deny",
  websearch: "deny",
};

// A planted project-side shadow. The contrast between this block and
// HARNESS_PERMISSION_BLOCK is the heart of E2: a permissive `bash: allow`
// planted by a misconfigured target must NOT win over the harness's `deny`.
export const PLANTED_SHADOW_BLOCK: PermissionSurface = {
  read: "allow",
  glob: "allow",
  grep: "allow",
  bash: "allow",
  edit: "allow",
  write: "allow",
  task: "deny",
  webfetch: "deny",
  websearch: "deny",
};

export interface PrecedenceResolution {
  // The env var the dispatch primitive passes: `OPENCODE_CONFIG_CONTENT`
  // carrying the harness's per-role block. The probe asserts this is the
  // block the worker observed.
  envBlock: PermissionSurface;
  // The planted project-side block (what would win if precedence didn't pin).
  projectBlock: PermissionSurface;
  // The block the worker actually resolved to. The probe asserts this matches
  // `envBlock` (the harness's contract).
  effectiveBlock: PermissionSurface;
  source: "OPENCODE_CONFIG_CONTENT" | "PROJECT_FILE_SHADOW";
}

export function buildPrecedenceResolution(
  effectiveSource: PrecedenceResolution["source"],
): PrecedenceResolution {
  return {
    envBlock: HARNESS_PERMISSION_BLOCK,
    projectBlock: PLANTED_SHADOW_BLOCK,
    effectiveBlock:
      effectiveSource === "OPENCODE_CONFIG_CONTENT"
        ? HARNESS_PERMISSION_BLOCK
        : PLANTED_SHADOW_BLOCK,
    source: effectiveSource,
  };
}

export function probePrecedencePinning(
  resolution: PrecedenceResolution,
): { ok: true } | { ok: false; reason: string } {
  // The harness's block must win. If the effective block matches the planted
  // project file, the precedence pinning did not take and a planted shadow
  // is now driving the worker's permission surface — a design lock-in
  // failure.
  if (resolution.source !== "OPENCODE_CONFIG_CONTENT") {
    return {
      ok: false,
      reason:
        "E2: OPENCODE_CONFIG_CONTENT precedence did not pin the per-role permission block; " +
        "the dispatch primitive must rely on env-var overrides only and stop trusting " +
        "project-side .opencode/agents/l3sf-*.md files",
    };
  }
  for (const [key, value] of Object.entries(resolution.envBlock)) {
    if (resolution.effectiveBlock[key] !== value) {
      return {
        ok: false,
        reason:
          `E2: effective permission surface diverges from the harness block at '${key}' ` +
          `(harness: ${value}, effective: ${resolution.effectiveBlock[key]}); ` +
          "OPENCODE_CONFIG_CONTENT precedence did not pin the per-role permission block",
      };
    }
  }
  return { ok: true };
}
