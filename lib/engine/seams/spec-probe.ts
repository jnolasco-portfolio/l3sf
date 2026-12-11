// Spec probe seam (ADR-0020, ticket `t06-fast-forward/01`).
//
// Deprecated: logic moved to `spec-durability.ts`. This file re-exports
// the public API for backward compatibility. New code should import from
// `spec-durability.ts` directly.
//
// The Orchestrator's T06 dispatch consults this seam before invoking the
// Refine Sub-agent. When the durable `.scratch/<feature>/spec.md` is already
// in place — file present, parseable frontmatter, every template section
// present, and `iter` matching the dispatch's current iter — the probe
// returns `"durable"` and the dispatch applies T06 directly with a
// `l3sf-spec-probe` envelope. The Sub-agent is skipped.

export {
  type SpecProbeResult,
  type SpecDurableChecker,
  type GhShellOut,
  validateSpec,
  DiskSpecChecker,
  GitHubSpecChecker,
} from "./spec-durability.ts";

// Legacy function wrappers for callers that haven't been updated yet.
export {
  /** @deprecated Use `new DiskSpecChecker(cwd).check(feature, currentIter)` */
  probeLocalSpec as probeLocalSpec,
  /** @deprecated Use `new GitHubSpecChecker(repo, shellOut).check(issueNumber, feature, currentIter)` */
  probeGhPrA as probeGhPrA,
} from "./spec-probe-legacy.ts";
