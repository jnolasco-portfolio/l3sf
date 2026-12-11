// GitHub tracker spec-creation seam (ticket 05 — l3sf-github-tracker).
//
// Consumes the frontmatter versions in the local spec file content
// (via `parseRefineSpec` from `lib/refine-spec.ts`) and the typed
// `shellOut` (mirroring `readPrReviewState` in `repository-gh.ts`),
// and drives the GitHub-path T06 dispatch surface — the issue-tracker
// side of the dispatch is a `gh`/`git` CLI abstraction through the
// injected `shellOut`, NOT a dedicated GitHub Sub-agent:
//
//   1. `git rev-parse <integration-branch>` → base SHA at PR open
//   2. `git checkout -b spec/<NN>-<slug> <integration-branch>`
//   3. `git add <specPath>`
//   4. `git commit -m "spec(<NN>): <subject>"`
//   5. `git push -u origin spec/<NN>-<slug>`
//   6. `gh pr create --base <integration-branch> --head spec/<NN>-<slug>
//        --body "Closes #<issue-number>. Spec for ticket <NN>."
//        --title "spec: ticket <NN> v<spec_version>"`
//   7. `gh issue comment <n> --body '<T06 announcement>'`
//
// Side effects (1)–(6) are HARD: a failure at any of them is a typed
// refusal (`kind: "refused"`) and no envelope is returned. The T06
// transition cannot fire on a refused path. Side effect (7) is SOFT:
// the PR exists by that point, so the audit-anchor comment is a
// nice-to-have. A failure here records a warning and the envelope is
// still returned.
//
// The T06 envelope is shaped so the existing `decide()` step-9c guard
// accepts it: a populated `refine_analysis` with `spec_path`, matching
// frontmatter versions, and every `SPEC_ELEMENTS` entry. The envelope
// stamps `agent: "l3sf-refine"` — the local Refine Sub-agent is the
// worker that generated the spec content; this seam is the issue-
// tracker side effect, not a worker. Greppability for the GH path
// survives via the `reason` text (`T06 (l3sf-refine via
// proposeT06FromGhPath): ... PR-A opened at <url>`).
//
// Pure types + Zod at the surface — no runtime dependency on
// LangGraph, Vercel AI SDK, or the live `gh` / `git` CLIs. Tests
// pass a cassette `shellOut`; production wires the real subprocess
// out of `bin/l3sf.ts`.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

import {
  parseRefineSpec,
  type ParsedRefineSpec,
} from "../../refine-spec.ts";
import {
  SPEC_ELEMENTS,
  type RefineAnalysis,
} from "../../refine-analysis.ts";
import { DispatchEnvelopeSchema, type RefineEnvelope } from "../envelope_impl/schemas.ts";

// `shellOut` contract the seam consumes — identical shape
// `readPrReviewState` and T08/T09/T10 dispatch seams use, so production
// wires the same adapter.
export interface GhRefineShellOut {
  (cmd: string): Promise<{ stdout: string }>;
}

/** Inputs the Refine Sub-agent on the GitHub path passes in. */
export interface ProposeT06FromGhPathOptions {
  readonly issueNumber: number;
  /** `owner/repo` slug — passed through to `gh pr create` and the Issue comment. */
  readonly repo: string;
  readonly ticketNumber: number;
  readonly ticketSlug: string;
  /** The local ticket path the dispatch entry is driving on. */
  readonly ticketPath: string;
  /** The feature slug (used in the default spec-path fallback). */
  readonly featureSlug: string;
  /** `.scratch/<feature>/spec.md` — recorded on the envelope's `refine_analysis.spec_path`. */
  readonly specPath: string;
  /** The full spec file content the Refine Sub-agent generated. The seam parses the frontmatter
   *  to recover `spec_version` / `acceptance_criteria_version` for the envelope. */
  readonly specFileContent: string;
  /** The integration branch the spec branch is cut from (resolved from `l3sf.config.json` `workspace.baseBranch`, else `main`). */
  readonly integrationBranch: string;
  /** Optional expected versions (default: read from the spec file's frontmatter).
   *  Used to assert the frontmatter versions match what the caller's ticket description claims. */
  readonly expectedSpecVersion?: string;
  readonly expectedAcceptanceCriteriaVersion?: string;
  /** Unique operation id for the dispatch tick (audit anchor). */
  readonly operationId?: string;
  /** Cassette or live subprocess hook. */
  readonly shellOut: GhRefineShellOut;
}

/** The discriminated outcome the seam returns. */
export type ProposeT06FromGhPathResult =
  | {
      kind: "applied";
      envelope: RefineEnvelope;
      /** The body the caller passes to `gh issue comment <n> --body <commentBody>`. */
      commentBody: string;
      /** The PR URL `gh pr create --json url` returned. */
      prUrl: string;
      /** The integration-branch base SHA captured before the spec branch cut. */
      baseSha: string;
      /** The spec branch name the seam cut. */
      specBranch: string;
      /** Soft-fail warnings (non-empty iff the audit-anchor post failed). */
      warnings: readonly string[];
    }
  | {
      kind: "refused";
      reason: string;
    };

/** `--json url,number` payload from `gh pr create`. */
const GhPrCreateResponseSchema = z.object({
  url: z.string().min(1),
  number: z.number(),
});

function specBranchFor(ticketNumber: number, ticketSlug: string): string {
  return `spec/${ticketNumber}-${ticketSlug}`;
}

function shellQuoteBody(body: string): string {
  return `'${body.replace(/'/g, `'\\''`)}'`;
}

function shellQuoteSubject(subject: string): string {
  return `'${subject.replace(/'/g, `'\\''`)}'`;
}

function prUrlFromCreateResponse(parsed: { url: string }): string {
  return parsed.url;
}

/**
 * Build the T06 `refine`-envelope the orchestrator's T06 guard accepts.
 *
 * Reads `spec_version` / `acceptance_criteria_version` from the spec
 * file's frontmatter (already parsed by the caller) and the schema
 * derives the `elements` array from every SPEC_ELEMENTS entry — the
 * Refine Sub-agent must include all 15 headings in the spec. The
 * envelope carries the PR URL + base SHA + spec branch as evidence
 * refs and an output artifact for audit log joining.
 *
 * Ticket 06 bug fix (mirrors the local-path fast-forward fix in
 * ticket 05): T06's step-5 evidence gate at
 * `lib/orchestrator-decide.ts:455-464` refuses empty `evidence_refs`
 * (the seam previously emitted an empty array, which would have
 * refused the dispatch on every PR-A open). The seam now also emits a
 * canonical `specification` artifact pointing at the on-PR-A spec path
 * and references it in `evidence_refs` so the gate passes. The seam
 * does NOT carry inline spec content (the spec lives on PR-A, not in
 * the envelope); `content_sha256` is unknown to the seam at envelope
 * build time, so the artifact is left canonical (uri only) — the
 * dispatch's `hydrateSpecArtifacts` will skip it (no inline content),
 * and the orchestrator-decide's `specMetadataMatches` step at T06 reads
 * the file from disk to verify versions + sections + iter.
 */
function buildT06RefineEnvelope(args: {
  ticketPath: string;
  operationId: string;
  parsedSpec: ParsedRefineSpec;
  specPath: string;
  specFileContent: string;
  baseSha: string;
  prUrl: string;
  specBranch: string;
  ticketNumber: number;
  issueNumber: number;
  repo: string;
}): RefineEnvelope {
  const ts = new Date().toISOString();
  const refineAnalysis: RefineAnalysis = {
    spec_path: args.specPath,
    spec_version: args.parsedSpec.spec_version,
    acceptance_criteria_version: args.parsedSpec.acceptance_criteria_version,
    elements: [...SPEC_ELEMENTS],
  };
  const specArtifactId = `artifact-spec-gh-pr-a-${args.specBranch}`;
  // The seam has the raw spec bytes as `specFileContent` (input). Hash
  // them so the canonical specification artifact carries a
  // `content_sha256` matching the file the seam is committing.
  const specSha = createHash("sha256")
    .update(args.specFileContent)
    .digest("hex");
  return {
    kind: "refine",
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "l3sf-refine",
    status: "succeeded",
    proposed_state: "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    reason:
      `T06 (l3sf-refine via proposeT06FromGhPath): spec written to ${args.specPath}, ` +
      `committed on ${args.specBranch}, ` +
      `PR-A opened at ${args.prUrl}, base SHA ${args.baseSha}`,
    refine_analysis: refineAnalysis,
    output_artifacts: [
      // Canonical specification artifact (ticket 06 bug fix). The spec
      // is on PR-A; the seam records the path + branch so the audit
      // log can resolve back to it. content_sha256 is unknown to the
      // seam (it never reads the file content again), so the artifact
      // is left canonical — the orchestrator-decide reads the file
      // itself when verifying metadata.
      {
        artifact_id: specArtifactId,
        type: "specification",
        uri: args.specPath,
        content_sha256: specSha,
        created_at: ts,
      },
      // PR-A URL captured as an artifact so the audit log can resolve
      // back to the spec PR; the seam's hard side-effects made this
      // possible (push succeeded + gh pr create succeeded).
      {
        artifact_id: `pr-url-${args.issueNumber}-${args.baseSha.slice(0, 7)}`,
        type: "diff",
        url: args.prUrl,
        description:
          `PR-A opening via gh pr create --base ${args.repo.split("/")[0]}...; ${args.specBranch}`,
        created_at: ts,
      },
    ],
    evidence_refs: [{ artifact_id: specArtifactId }],
    warnings: [],
    errors: [],
    created_at: ts,
  };
}

function buildT06CommentBody(args: {
  specVersion: string;
  acceptanceCriteriaVersion: string;
  prUrl: string;
  baseSha: string;
  operationId: string;
  specBranch: string;
  ticketNumber: number;
  issueNumber: number;
}): string {
  return [
    `## T06 (spec opened) — PR-A ready for review`,
    ``,
    `- transition: T06 (ready-to-spec → spec-awaiting-human)`,
    `- pr_url: ${args.prUrl}`,
    `- spec_branch: ${args.specBranch}`,
    `- spec_version: ${args.specVersion}`,
    `- acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `- integration_branch_base_sha: ${args.baseSha}`,
    `- operation_id: ${args.operationId}`,
    ``,
    `Spec for ticket ${args.ticketNumber} is now on PR-A (#${args.issueNumber}); awaiting human review at ${args.prUrl}.`,
  ].join("\n");
}

/**
 * The GitHub-path Refine Sub-agent entry point. Drives the seven-
 * step pipeline from spec branch cut through PR-A opening and the
 * T06 Issue comment, capturing the base SHA at PR open so the audit
 * anchor always references the actual integration-branch tip the spec
 * was cut from.
 *
 * Returns `applied` (envelope + commentBody + PR URL + base SHA +
 * spec branch) on success, `refused` (typed refusal carrying the
 * specific failing side effect) on any hard failure.
 *
 * Pure types + Zod at the surface — does NOT spawn `gh` or `git`
 * directly. Caller-supplied `shellOut` (tests pass a cassette;
 * production wires the subprocess out of `bin/l3sf.ts`).
 */
export async function proposeT06FromGhPath(
  options: ProposeT06FromGhPathOptions,
): Promise<ProposeT06FromGhPathResult> {
  const operationId = options.operationId ?? `op-gh-t06-${randomUUID()}`;
  const specBranch = specBranchFor(options.ticketNumber, options.ticketSlug);

  // 0. Validate the frontmatter matches the caller's expected versions
  //    (when supplied). The envelope's `refine_analysis` versions MUST
  //    equal the spec file's frontmatter versions — otherwise the
  //    audit log will reference versions that the spec never declared.
  const parsed = parseRefineSpec(options.specFileContent);
  if (!parsed.ok) {
    const issuesText = parsed.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return { kind: "refused", reason: `spec frontmatter parse failure: ${issuesText}` };
  }

  if (
    options.expectedSpecVersion !== undefined &&
    parsed.spec.spec_version !== options.expectedSpecVersion
  ) {
    return {
      kind: "refused",
      reason:
        `version mismatch: spec frontmatter declares spec_version="${parsed.spec.spec_version}", ` +
        `but caller's ticket claims "${options.expectedSpecVersion}"`,
    };
  }
  if (
    options.expectedAcceptanceCriteriaVersion !== undefined &&
    parsed.spec.acceptance_criteria_version !==
      options.expectedAcceptanceCriteriaVersion
  ) {
    return {
      kind: "refused",
      reason:
        `version mismatch: spec frontmatter declares acceptance_criteria_version="${parsed.spec.acceptance_criteria_version}", ` +
        `but caller's ticket claims "${options.expectedAcceptanceCriteriaVersion}"`,
    };
  }

  // 1. Capture the integration-branch base SHA BEFORE cutting the
  //    spec branch, so the audit anchor references the integration
  //    tip the PR-A was opened against.
  let baseSha: string;
  try {
    const { stdout } = await options.shellOut(
      `git rev-parse ${options.integrationBranch}`,
    );
    baseSha = stdout.trim();
    if (baseSha.length === 0) {
      return {
        kind: "refused",
        reason: `git rev-parse ${options.integrationBranch} returned empty stdout`,
      };
    }
  } catch (err) {
    return {
      kind: "refused",
      reason: `git rev-parse ${options.integrationBranch} failed: ${(err as Error).message}`,
    };
  }

  // 2. Cut the spec branch.
  try {
    await options.shellOut(
      `git checkout -b ${specBranch} ${options.integrationBranch}`,
    );
  } catch (err) {
    return {
      kind: "refused",
      reason: `git checkout -b ${specBranch} ${options.integrationBranch} failed: ${(err as Error).message}`,
    };
  }

  // 3. Stage the spec file at the canonical location
  //    (.scratch/<feature>/spec.md).
  try {
    await options.shellOut(`git add ${options.specPath}`);
  } catch (err) {
    return {
      kind: "refused",
      reason: `git add ${options.specPath} failed: ${(err as Error).message}`,
    };
  }

  // 4. Commit the spec on the new branch. Subject includes the
  //    ticket number + the spec_version so `git log` makes the audit
  //    trail grep-able.
  const commitSubject =
    `spec(${options.ticketNumber}): spec_version ${parsed.spec.spec_version}`;
  try {
    await options.shellOut(
      `git commit -m ${shellQuoteSubject(commitSubject)}`,
    );
  } catch (err) {
    return {
      kind: "refused",
      reason: `git commit failed: ${(err as Error).message}`,
    };
  }

  // 5. Push the spec branch to the remote so `gh pr create` can read
  //    it. -u sets upstream so subsequent `git push` is implicit.
  try {
    await options.shellOut(`git push -u origin ${specBranch}`);
  } catch (err) {
    return {
      kind: "refused",
      reason: `git push -u origin ${specBranch} failed: ${(err as Error).message}`,
    };
  }

  // 6. Open PR-A against the integration branch. The body + title
  //    strings are exact per ticket 05 AC.
  const prBody =
    `Closes #${options.issueNumber}. Spec for ticket ${options.ticketNumber}.`;
  const prTitle =
    `spec: ticket ${options.ticketNumber} v${parsed.spec.spec_version}`;
  let prUrl: string;
  try {
    const { stdout } = await options.shellOut(
      `gh pr create --repo ${options.repo} ` +
        `--base ${options.integrationBranch} ` +
        `--head ${specBranch} ` +
        `--body ${shellQuoteBody(prBody)} ` +
        `--title ${shellQuoteSubject(prTitle)}`,
    );
    let parsedPr;
    try {
      parsedPr = GhPrCreateResponseSchema.parse(JSON.parse(stdout.trim()));
    } catch (err) {
      return {
        kind: "refused",
        reason: `gh pr create returned unparseable JSON: ${(err as Error).message}; ` +
          `raw=${stdout.trim().slice(0, 200)}`,
      };
    }
    prUrl = prUrlFromCreateResponse(parsedPr);
  } catch (err) {
    return {
      kind: "refused",
      reason: `gh pr create failed: ${(err as Error).message}`,
    };
  }

  // Build the envelope now that the PR exists. The schema is
  // surfaced so downstream callers (orchestrator-decide.ts) re-parse
  // through the canonical Zod schema before applying T06.
  const envelope = buildT06RefineEnvelope({
    ticketPath: options.ticketPath,
    operationId,
    parsedSpec: parsed.spec,
    specPath: options.specPath,
    specFileContent: options.specFileContent,
    baseSha,
    prUrl,
    specBranch,
    ticketNumber: options.ticketNumber,
    issueNumber: options.issueNumber,
    repo: options.repo,
  });
  const validation = DispatchEnvelopeSchema.safeParse(envelope);
  if (!validation.success) {
    return {
      kind: "refused",
      reason: `internal envelope validation failed: ${validation.error.message}`,
    };
  }

  // 7. Post the T06 announcement Issue comment (SOFT — audit anchor
  //    only; the PR exists by this point).
  const commentBody = buildT06CommentBody({
    specVersion: parsed.spec.spec_version,
    acceptanceCriteriaVersion: parsed.spec.acceptance_criteria_version,
    prUrl,
    baseSha,
    operationId,
    specBranch,
    ticketNumber: options.ticketNumber,
    issueNumber: options.issueNumber,
  });

  const warnings: string[] = [];
  try {
    await options.shellOut(
      `gh issue comment --repo ${options.repo} ${options.issueNumber} ` +
        `--body ${shellQuoteBody(commentBody)}`,
    );
  } catch {
    warnings.push(
      `issue comment post failed (T06 audit anchor on ${prUrl}); ` +
        `transition still applies`,
    );
  }

  return {
    kind: "applied",
    envelope: validation.data as RefineEnvelope,
    commentBody,
    prUrl,
    baseSha,
    specBranch,
    warnings,
  };
}
