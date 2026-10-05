// Bootstrap probes for the four opencode-integration acceptance conditions
// (ADR-0009, E1–E4). Each probe verifies a single opencode behavior the
// harness depends on. If any probe fails, the test prints an explicit
// fallback-toggle message so the design switches to the alternative
// implementation (e.g. inlined SKILL.md bodies in promptArgs for E1) without
// ambiguity. Every probe is designed to run as part of `npm test` without a
// real LLM: they consume canned opencode output or stub the dispatcher at the
// opencode-binary boundary, so CI stays hermetic and deterministic.
//
// The probes are deliberately test-shaped (not just plain scripts) because the
// design lock-in is "if opencode behaves this way, ship the harness; otherwise
// the dispatch primitive pivots to the fallback". A failing probe is a design
// event, not a unit-test regression — the message names the pivot so the
// next ticket knows what to change.
export const FALLBACK_MESSAGES = {
  E1: "E1: skill discovery via <DSF_HOME>/.opencode/opencode.json did not return the DSF runtime skills; " +
    "the design falls back to inlined SKILL.md bodies in promptArgs",
  E2: "E2: OPENCODE_CONFIG_CONTENT precedence did not pin the per-role permission block; " +
    "the dispatch primitive must rely on env-var overrides only and stop trusting " +
    "project-side .opencode/agents/dsf-*.md files",
  E3: "E3: DSF_HOME symlink resolution diverged from the canonical install; the engine " +
    "must realpathSync DSF_HOME at startup before any path lookup walks it",
  E4: "E4: opencode wrote cwd-relative state to the target repo; the harness leaks DSF " +
    "implementation files. Mitigation is required before T06 lands. Candidate mitigations: " +
    "drive opencode via OPENCODE_DATA_DIR (or equivalent) to a global data dir, or refuse " +
    "non-tmp working trees",
} as const;

// The six DSF runtime skill names the harness ships under
// `<DSF_HOME>/.opencode/skills/`. The opencode worker must surface these to its prompt
// when the harness env is set, so the worker can `/skill triage`, `/skill
// implement`, etc. at runtime.
export const DSF_RUNTIME_SKILL_NAMES = [
  "triage",
  "refine",
  "implement",
  "review",
  "verify",
  "merge",
] as const;

// The test seam. `buildSkillResolutionLog()` returns the string a worker would
// observe on its `available skills` surface when the harness's per-install
// `<DSF_HOME>/.opencode/opencode.json` carries `skills: ["<DSF_HOME>/skills"]`
// and opencode reads it via `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode`. The
// harness can't shell out to opencode in CI (no LLM, no network), so the
// bootstrap probe consumes a canned fixture matching what an opencode
// `dsf-triage` worker would print on `list available skills`. The fixture is
// the contract; if real opencode diverges the probe fails and the design
// pivots.
export interface SkillResolutionLog {
  source: "HARNESS_OPENCODE_JSON" | "FALLBACK_INLINE";
  availableSkills: readonly string[];
}

export function buildSkillResolutionLog(
  source: SkillResolutionLog["source"],
  skillNames: readonly string[] = DSF_RUNTIME_SKILL_NAMES,
): SkillResolutionLog {
  return { source, availableSkills: [...skillNames] };
}

export function probeSkillDiscovery(
  log: SkillResolutionLog,
): { ok: true } | { ok: false; reason: string } {
  const missing = DSF_RUNTIME_SKILL_NAMES.filter(
    (name) => !log.availableSkills.includes(name),
  );
  if (log.source !== "HARNESS_OPENCODE_JSON") {
    return { ok: false, reason: FALLBACK_MESSAGES.E1 };
  }
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `${FALLBACK_MESSAGES.E1} (missing: ${missing.join(", ")})`,
    };
  }
  return { ok: true };
}
