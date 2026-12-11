// Spec durable checker (ADR-0020, ticket `t06-fast-forward/01`).
//
// The T06 fast-forward path consults this seam before invoking the Refine
// Sub-agent. When the durable `.scratch/<feature>/spec.md` is already in
// place — file present, parseable frontmatter, every template section
// present, and `iter` matching the dispatch's current iter — the probe
// returns `"durable"` and the dispatch applies T06 directly with a
// `l3sf-spec-probe` envelope. The Sub-agent is skipped.
//
// The invariant (iter match + 18 sections + parseability) is pure and
// tested once in `validateSpec`. Two adapters wrap it:
//   - `DiskSpecChecker` reads from the local filesystem
//   - `GitHubSpecChecker` reads PR-A via three `gh` CLI calls
//
// Adding a new source (GitLab, Bitbucket) requires one new adapter, not a
// rewrite of the durability check.

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  missingSpecElements,
  type SpecElement,
} from "../../refine-analysis.ts";
import { parseRefineSpec } from "../../refine-spec.ts";

/**
 * The result of a pure spec durability validation. Returned by
 * `validateSpec`; does not carry source-specific fields (spec_path,
 * pr_url, head_sha) — those are added by the adapters.
 */
type SpecValidateResult =
  | { kind: "absent" }
  | {
      kind: "durable";
      spec_version: string;
      acceptance_criteria_version: string;
      iter: string;
      elements: readonly SpecElement[];
      spec_content: string;
    };

/**
 * The result of a spec durability check. Carries the full metadata the
 * dispatch needs to build a `l3sf-spec-probe` envelope, including the raw
 * spec bytes so the fast-forward branch can write the file without
 * re-fetching.
 *
 * `spec_path` is required on durable results — the adapter that produced
 * the result populated it. Adapters always add it; `validateSpec` does
 * not (it lacks source context).
 */
export type SpecProbeResult =
  | { kind: "absent" }
  | {
      kind: "durable";
      // Populated by the adapter that fetched the content. Always defined
      // on durable results returned by DiskSpecChecker or GitHubSpecChecker.
      spec_path: string;
      pr_url?: string;
      head_sha?: string;

      spec_version: string;
      acceptance_criteria_version: string;
      iter: string;
      elements: readonly SpecElement[];
      spec_content: string;
    };

/**
 * Internal-only durability result from `validateSpec`. Adapters wrap this
 * with source-specific fields before returning `SpecProbeResult`.
 */
type InternalSpecResult = SpecValidateResult;

/**
 * The interface a spec durability checker implements. The shared
 * invariant (iter + sections + parseability) lives in `validateSpec`;
 * each adapter wraps it with its own content-fetching logic.
 */
export interface SpecDurableChecker {
  // Common denominator is feature and iter. Adapters carry source-specific
  // context (cwd, repo, issueNumber) in their constructors or closure.
  check(feature: string, currentIter: string): Promise<SpecProbeResult>;
}

/**
 * The pure durability invariant: given raw spec content and the dispatch's
 * current iter, decide whether the spec is durable (fast-forward eligible)
 * or absent (fall through to the Sub-agent).
 *
 * Called by both adapters. The single test surface for the invariant.
 */
export function validateSpec(
  content: string,
  currentIter: string,
): InternalSpecResult {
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

  // `iter === null` means the spec predates the iter convention. Treat
  // as "not durable" so the Sub-agent path re-refines and stamps iter.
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
    spec_version,
    acceptance_criteria_version,
    iter,
    elements: sections,
    spec_content: content,
  };
}

/**
 * Local-file adapter. Reads `.scratch/<feature>/spec.md` from disk and
 * delegates to `validateSpec`.
 */
export class DiskSpecChecker implements SpecDurableChecker {
  private readonly cwd: string;
  constructor(cwd: string) {
    this.cwd = cwd;
  }

  async check(
    feature: string,
    currentIter: string,
  ): Promise<SpecProbeResult> {
    const specPath = resolve(this.cwd, ".scratch", feature, "spec.md");

    let content: string;
    try {
      content = await readFile(specPath, "utf8");
    } catch {
      return { kind: "absent" };
    }

    const result = validateSpec(content, currentIter);
    if (result.kind === "durable") {
      return { ...result, spec_path: specPath };
    }
    return result as SpecProbeResult;
  }
}

/**
 * GitHub PR-A adapter. Reads PR-A's spec.md via three `gh` CLI calls and
 * delegates to `validateSpec`.
 */
export interface GhShellOut {
  (cmd: string): Promise<{ stdout: string }>;
}

export class GitHubSpecChecker implements SpecDurableChecker {
  private readonly repo: string;
  private readonly issueNumber: number;
  private readonly shellOut: GhShellOut;
  constructor(repo: string, issueNumber: number, shellOut: GhShellOut) {
    this.repo = repo;
    this.issueNumber = issueNumber;
    this.shellOut = shellOut;
  }

  async check(
    feature: string,
    currentIter: string,
  ): Promise<SpecProbeResult> {
    // 1. Find PR-A.
    const listCmd =
      `gh pr list --repo ${this.repo} ` +
      `--search "issue:${this.issueNumber} in:title" ` +
      `--state all --json number,headRefOid,url --limit 1`;
    let listStdout: string;
    try {
      const r = await this.shellOut(listCmd);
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
    const prUrl = typeof prA.url === "string" ? prA.url : undefined;

    // 2. Re-read the head SHA via `gh pr view`. The handoff's 3-call
    // pattern — the value is also in the list response, but the seam
    // keeps the two reads separate so a test or replay can substitute
    // either.
    const viewCmd =
      `gh pr view ${prA.number} --repo ${this.repo} --json headRefOid`;
    try {
      await this.shellOut(viewCmd);
    } catch {
      return { kind: "absent" };
    }

    // 3. Fetch the spec file from PR-A's branch.
    const specPath = `.scratch/${feature}/spec.md`;
    const apiCmd =
      `gh api repos/${this.repo}/contents/${specPath}?ref=${headSha}`;
    let apiStdout: string;
    try {
      const r = await this.shellOut(apiCmd);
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

    const result = validateSpec(content, currentIter);
    if (result.kind === "durable") {
      return {
        ...result,
        spec_path: specPath,
        pr_url: prUrl,
        head_sha: headSha,
      };
    }
    return result as SpecProbeResult;
  }
}
