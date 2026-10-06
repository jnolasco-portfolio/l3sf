// `spec-probe` seam (ADR-0020, ticket `t06-fast-forward/01`).
//
// The Orchestrator's T06 dispatch consults this seam before invoking the
// Refine Sub-agent. When the durable `.scratch/<feature>/spec.md` is already
// in place — file present, parseable frontmatter, every template section
// present, and `iter` matching the dispatch's current iter — the probe
// returns `"durable"` and the dispatch applies T06 directly with a
// `dsf-spec-probe` envelope. The Sub-agent is skipped. `regenerateAcceptanceChecklist`
// and the other post-render steps still fire (the dispatch's existing
// `if (envelope.kind === "refine")` block).
//
// The guard is conservative. Any of the following returns `"absent"` and the
// dispatch falls through to the existing Sub-agent path:
//   - `.scratch/<feature>/spec.md` is missing or unreadable
//   - the frontmatter is missing, or `spec_version` /
//     `acceptance_criteria_version` is missing or empty
//   - the body is missing one of the 18 template sections
//   - the frontmatter `iter` is missing (pre-iter spec files are never
//     fast-forwarded without a re-refine)
//   - the frontmatter `iter` does not equal the dispatch's `currentIter`
//
// `probeGhPrA` is a stub. The follow-up ticket implements the GitHub probe
// (reads PR-A from the issue's closing PR via the GitHub API; same iter
// check). For now it always returns `"absent"` so the GitHub path falls
// through to the Sub-agent until the seam is fully wired.

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  missingSpecElements,
  type SpecElement,
} from "../../refine-analysis.ts";
import { parseRefineSpec } from "../../refine-spec.ts";

export type SpecProbeResult =
  | { kind: "absent" }
  | {
      kind: "durable";
      spec_path: string;
      spec_version: string;
      acceptance_criteria_version: string;
      iter: string;
      elements: readonly SpecElement[];
    };

export interface ProbeLocalSpecInput {
  feature: string;
  cwd: string;
  // The T06 round count the dispatch is currently processing, as a string
  // (stringly-typed to match the spec.md frontmatter convention). Computed
  // by the dispatch as `auditEvents.filter(e => e.transition_id === "T06").length + 1`.
  currentIter: string;
}

// Reads the durable `.scratch/<feature>/spec.md` and decides whether the
// file is already what the current T06 dispatch would write. Conservative:
// returns `"absent"` on any failure (missing file, unparseable frontmatter,
// missing sections, missing `iter`, or `iter` mismatch).
export async function probeLocalSpec(
  input: ProbeLocalSpecInput,
): Promise<SpecProbeResult> {
  const { feature, cwd, currentIter } = input;
  const specPath = resolve(cwd, ".scratch", feature, "spec.md");

  let content: string;
  try {
    content = await readFile(specPath, "utf8");
  } catch {
    return { kind: "absent" };
  }

  const parsed = parseRefineSpec(content);
  if (!parsed.ok) {
    return { kind: "absent" };
  }

  const {
    spec_version,
    acceptance_criteria_version,
    iter,
    sections,
  } = parsed.spec;

  // `iter === null` means the spec file predates the iter convention. Treat
  // as "not durable" so the Sub-agent path re-refines and stamps iter. This
  // is the documented backward-compat behavior: pre-iter spec files never
  // fast-forward without a re-refine.
  if (iter === null) {
    return { kind: "absent" };
  }

  // The iter check is the primary durability signal: a stale iter means the
  // spec was written by a prior round and the current dispatch must produce
  // a new one. The probe is conservative — a mismatch always falls through.
  if (iter !== currentIter) {
    return { kind: "absent" };
  }

  const missing = missingSpecElements([...sections]);
  if (missing.length > 0) {
    return { kind: "absent" };
  }

  return {
    kind: "durable",
    spec_path: specPath,
    spec_version,
    acceptance_criteria_version,
    iter,
    elements: sections,
  };
}

// GitHub probe stub. The follow-up ticket wires this to read PR-A from the
// issue's closing PR via the GitHub API and apply the same iter guard. For
// now it always returns `"absent"` so the GitHub path falls through to the
// Sub-agent until the seam is fully implemented.
export async function probeGhPrA(_input: {
  issueNumber: number;
  repo: string;
  currentIter: string;
}): Promise<SpecProbeResult> {
  return { kind: "absent" };
}
