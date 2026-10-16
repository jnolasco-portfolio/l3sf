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
// `probeGhPrA` is the GitHub counterpart of `probeLocalSpec`
// (ADR-0020, ticket `t06-fast-forward/02`). It reads PR-A from the
// issue's closing PR via the `gh` CLI and applies the same iter guard.
// The dispatch wiring (calling `probeGhPrA` from the GH-path T06
// dispatch instead of `probeLocalSpec`) is the separate
// `/dsf-to-tickets` GitHub path ticket per ADR-0020's "Future" section;
// this seam is the function only.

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
      // The raw spec.md bytes (ticket 05, ADR-0020). For probeLocalSpec
      // this is the disk content the probe just read; for probeGhPrA
      // this is the decoded base64 payload from `gh api
      // repos/<repo>/contents/<specPath>?ref=<headSha>`. The dispatch
      // uses it on the GH-path fast-forward to write the spec to
      // `cwd/.scratch/<feature>/spec.md` so the post-render
      // `regenerateAcceptanceChecklist` step can read it (tickets 05 +
      // 17 + ADR-0014). Local-path probes also carry the bytes even
    // though the dispatch reads the file itself — the shape is uniform
    // so `buildProbeEnvelope` / `buildGhProbeEnvelope` can share
    // source data.
      spec_content: string;
      // GH-path audit anchor (ticket 05). Populated only by probeGhPrA
      // from `gh pr list`; undefined on local-path durable results.
      // The dispatch reads these on the GH-path fast-forward branch
      // and threads them into buildGhProbeEnvelope for the audit
      // marker text (PR-A URL + head SHA reference).
      pr_url?: string;
      head_sha?: string;
    };

export interface ProbeLocalSpecInput {
  feature: string;
  cwd: string;
  // The T06 round count the dispatch is currently processing, as a string
  // (stringly-typed to match the spec.md frontmatter convention). Computed
  // by the dispatch's `t06RoundCount` helper as the number of `transition`
  // events with `transition_id === "T06"` plus one. T06 `note` events (body
  // checklist, research provenance) are deliberately excluded.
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
    spec_content: content,
  };
}

// GitHub counterpart of `probeLocalSpec` (ADR-0020, ticket
// `t06-fast-forward/02`). Reads PR-A — the issue's closing PR, opened at
// T06 by `refine-github-path.ts` — and checks whether its durable
// `.scratch/<feature>/spec.md` already matches the dispatch's current
// iter. Three `gh` CLI calls, in order, routed through the injected
// `shellOut` (mirroring `FetchDependencies.shellOut` and
// `GhShellOut.shellOut`):
//
//   1. `gh pr list --repo <repo> --search "issue:<NN> in:title" --state all
//       --json number,headRefOid,url --limit 1` — find PR-A.
//   2. `gh pr view <PR-A> --repo <repo> --json headRefOid` — re-read the
//       head SHA (the handoff's 3-call pattern; the value is also in the
//       list response, but the seam keeps the two reads separate so a
//       test or replay can substitute either).
//   3. `gh api repos/<repo>/contents/.scratch/<feature>/spec.md?ref=<headSha>`
//       — fetch the spec file content (base64-encoded JSON envelope).
//
// On every failure path (any `gh` call throws, JSON.parse fails,
// base64 content missing, `parseRefineSpec` rejects, `iter` is null or
// mismatched, or a template section is missing) the probe returns
// `"absent"`. The seam is fail-soft by design so a misconfigured `gh`
// environment never blocks a T06 dispatch — the Sub-agent path stays
// the safe fallback.
//
// The dispatch wiring (calling `probeGhPrA` from the GH-path T06
// dispatch instead of `probeLocalSpec`) is the separate
// `/dsf-to-tickets` GitHub path ticket per ADR-0020's "Future"
// section; this seam is the function only.

export interface ProbeGhPrAInput {
  readonly issueNumber: number;
  readonly repo: string;
  readonly feature: string;
  readonly currentIter: string;
  // Mirrors `FetchDependencies.shellOut` and `GhShellOut.shellOut`.
  readonly shellOut: (cmd: string) => Promise<{ stdout: string }>;
}

export async function probeGhPrA(
  input: ProbeGhPrAInput,
): Promise<SpecProbeResult> {
  const { issueNumber, repo, feature, currentIter, shellOut } = input;

  // 1. Find PR-A.
  const listCmd =
    `gh pr list --repo ${repo} ` +
    `--search "issue:${issueNumber} in:title" ` +
    `--state all --json number,headRefOid,url --limit 1`;
  let listStdout: string;
  try {
    const r = await shellOut(listCmd);
    listStdout = r.stdout;
  } catch {
    return { kind: "absent" };
  }

  let prAList: unknown;
  try {
    prAList = JSON.parse(listStdout);
  } catch {
    return { kind: "absent" };
  }
  if (!Array.isArray(prAList) || prAList.length === 0) {
    return { kind: "absent" };
  }
  const prA = prAList[0] as {
    number?: unknown;
    headRefOid?: unknown;
    url?: unknown;
  };
  if (
    typeof prA.number !== "number" ||
    typeof prA.headRefOid !== "string"
  ) {
    return { kind: "absent" };
  }
  const headSha = prA.headRefOid;

  // 2. Re-read the head SHA via `gh pr view`. The handoff's 3-call pattern.
  const viewCmd =
    `gh pr view ${prA.number} --repo ${repo} --json headRefOid`;
  try {
    await shellOut(viewCmd);
  } catch {
    return { kind: "absent" };
  }

  // 3. Fetch the spec file from PR-A's branch.
  const specPath = `.scratch/${feature}/spec.md`;
  const apiCmd =
    `gh api repos/${repo}/contents/${specPath}?ref=${headSha}`;
  let apiStdout: string;
  try {
    const r = await shellOut(apiCmd);
    apiStdout = r.stdout;
  } catch {
    return { kind: "absent" };
  }

  let apiParsed: unknown;
  try {
    apiParsed = JSON.parse(apiStdout);
  } catch {
    return { kind: "absent" };
  }
  if (
    typeof apiParsed !== "object" ||
    apiParsed === null ||
    (apiParsed as { encoding?: unknown }).encoding !== "base64" ||
    typeof (apiParsed as { content?: unknown }).content !== "string"
  ) {
    return { kind: "absent" };
  }
  const content = Buffer.from(
    (apiParsed as { content: string }).content,
    "base64",
  ).toString("utf8");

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

  // `iter === null` means the spec on PR-A predates the iter convention.
  // Same conservative behavior as the local probe: re-refine and stamp iter.
  if (iter === null) {
    return { kind: "absent" };
  }
  // Stale iter → fall through to the Sub-agent path.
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
    spec_content: content,
    pr_url: typeof prA.url === "string" ? prA.url : undefined,
    head_sha: headSha,
  };
}
