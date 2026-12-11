// GitHub tracker implement-creation seam (ticket 06 — l3sf-github-tracker).
//
// Mirrors `refine-github-path.ts`'s shape on the implement path:
// drives the GitHub-path Implement Sub-agent's T11 surface:
//
//   1. `git rev-parse <integration-branch>` → base SHA at PR open
//   2. `git checkout -b ticket/<NN>-<slug> <integration-branch>`
//   3. `git add <files...>`
//   4. `git commit -m "<subject>"`
//   5. `git rev-parse HEAD` → literal commit SHA for the envelope
//   6. `git push -u origin ticket/<NN>-<slug>`
//   7. `gh pr create --base <integration-branch> --head ticket/<NN>-<slug>
//        --body "Closes #<issue-number>. Implements ticket <NN>."
//        --title "feat: ticket <NN> v<spec_version>"`
//   8. `gh issue comment <n> --body '<T11 announcement>'`
//
// Side effects (1)–(7) are HARD: a failure at any of them is a typed
// refusal (`kind: "refused"`) and no envelope is returned. The T11
// transition cannot fire on a refused path. Side effect (8) is SOFT:
// the PR exists by that point, so the audit-anchor comment is a
// nice-to-have. A failure here records a warning and the envelope is
// still returned.
//
// The T11 envelope is shaped so the existing `decide()` step-9c guard
// accepts it: a populated `implement_analysis` with the literal
// `commit_sha`, matching `spec_version` / `acceptance_criteria_version`,
// `scope_change: false`, `scope_change_reason: null`, and an
// `output_artifacts` entry of `type: "commit"` whose `artifact_id`
// matches the `commit-<sha>` convention the audit log joins against
// (per `envelope_impl/schemas.ts` preprocess contract).
//
// Pure types + Zod at the surface — no runtime dependency on LangGraph,
// Vercel AI SDK, or the live `gh` / `git` CLIs. Tests pass a cassette
// `shellOut`; production wires the real subprocess out of `bin/l3sf.ts`.
import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  buildImplementAnalysis,
  type ImplementAnalysis,
} from "../../implement-analysis.ts";
import { DispatchEnvelopeSchema, type ImplementEnvelope } from "../envelope_impl/schemas.ts";

// `shellOut` contract the seam consumes — identical shape
// `readPrReviewState` and the T06/T08/T09/T10 seams use, so production
// wires the same adapter.
export interface GhImplementShellOut {
  (cmd: string): Promise<{ stdout: string }>;
}

/** Inputs the Implement Sub-agent on the GitHub path passes in. */
export interface ProposeT11FromGhPathOptions {
  readonly issueNumber: number;
  /** `owner/repo` slug — passed through to `gh pr create` and the Issue comment. */
  readonly repo: string;
  readonly ticketNumber: number;
  readonly ticketSlug: string;
  /** The local ticket path the dispatch entry is driving on. */
  readonly ticketPath: string;
  /** Implementation files to stage on the implementation branch (relative paths). */
  readonly files: readonly string[];
  /** Commit subject the implementer chose; passed verbatim to `git commit -m`. */
  readonly commitSubject: string;
  /** The approved spec versions — recorded on the envelope for audit traceability. */
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  /** The integration branch the implementation branch is cut from (resolved from `l3sf.config.json` `workspace.baseBranch`, else `main`). */
  readonly integrationBranch: string;
  /** Optional expected versions (default: trust the caller's specVersion/AC).
   *  Used to assert the caller's recorded versions match the spec the T08
   *  approval actually decided on — refuses on mismatch. */
  readonly expectedSpecVersion?: string;
  readonly expectedAcceptanceCriteriaVersion?: string;
  /** Unique operation id for the dispatch tick (audit anchor). */
  readonly operationId?: string;
  /** Cassette or live subprocess hook. */
  readonly shellOut: GhImplementShellOut;
}

/** The discriminated outcome the seam returns. */
export type ProposeT11FromGhPathResult =
  | {
      kind: "applied";
      envelope: ImplementEnvelope;
      /** The body the caller passes to `gh issue comment <n> --body <commentBody>`. */
      commentBody: string;
      /** The PR URL `gh pr create --json url` returned. */
      prUrl: string;
      /** The integration-branch base SHA captured before the implementation branch cut. */
      baseSha: string;
      /** The literal implement commit SHA `git rev-parse HEAD` returned. */
      commitSha: string;
      /** The implementation branch name the seam cut. */
      implementationBranch: string;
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

function implementationBranchFor(ticketNumber: number, ticketSlug: string): string {
  return `ticket/${ticketNumber}-${ticketSlug}`;
}

function shellQuoteBody(body: string): string {
  return `'${body.replace(/'/g, `'\\''`)}'`;
}

function shellQuoteSubject(subject: string): string {
  return `'${subject.replace(/'/g, `'\\''`)}'`;
}

/**
 * Build the T11 `implement`-envelope the orchestrator's T11 guard accepts.
 *
 * Reads `commit_sha` from `git rev-parse HEAD` (already returned by the
 * caller-supplied cassette), the spec/AC versions from the caller's
 * options, and produces a typed `implement_analysis` with
 * `scope_change: false` (the success path) and an `output_artifacts`
 * entry of `type: "commit"` whose `artifact_id` matches the
 * `commit-<sha>` convention the audit log joins against.
 */
function buildT11ImplementEnvelope(args: {
  ticketPath: string;
  operationId: string;
  commitSha: string;
  specVersion: string;
  acceptanceCriteriaVersion: string;
  baseSha: string;
  prUrl: string;
  implementationBranch: string;
  ticketNumber: number;
  issueNumber: number;
  repo: string;
}): ImplementEnvelope {
  const ts = new Date().toISOString();
  const implementAnalysis: ImplementAnalysis = buildImplementAnalysis({
    commit_sha: args.commitSha,
    spec_version: args.specVersion,
    acceptance_criteria_version: args.acceptanceCriteriaVersion,
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: false,
    scope_change_reason: null,
    incomplete_reason: null,
  });
  return {
    kind: "implement",
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "l3sf-github-tracker-implement",
    status: "succeeded",
    proposed_state: "ready-for-ci",
    current_state_observed: "ready-to-implement",
    reason:
      `T11: implementation committed at ${args.commitSha} on ${args.implementationBranch}, ` +
      `PR-B opened at ${args.prUrl}, base SHA ${args.baseSha}`,
    implement_analysis: implementAnalysis,
    output_artifacts: [
      // The commit artifact's `artifact_id` matches the `commit-<sha>`
      // convention the audit log joins against (see
      // envelope_impl/schemas.ts preprocess contract). URI points at the
      // local git ref so the audit can resolve back to the literal SHA.
      {
        artifact_id: `commit-${args.commitSha}`,
        type: "commit",
        uri: `.git/refs/heads/${args.implementationBranch}`,
        created_at: ts,
      },
    ],
    evidence_refs: [
      { artifact_id: `commit-${args.commitSha}` },
    ],
    warnings: [],
    errors: [],
    created_at: ts,
  };
}

function buildT11CommentBody(args: {
  specVersion: string;
  acceptanceCriteriaVersion: string;
  prUrl: string;
  baseSha: string;
  commitSha: string;
  operationId: string;
  implementationBranch: string;
  ticketNumber: number;
  issueNumber: number;
}): string {
  return [
    `## T11 (implementation committed) — PR-B ready for review`,
    ``,
    `- transition: T11 (ready-to-implement → ready-for-ci)`,
    `- pr_url: ${args.prUrl}`,
    `- implementation_branch: ${args.implementationBranch}`,
    `- commit_sha: ${args.commitSha}`,
    `- spec_version: ${args.specVersion}`,
    `- acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `- integration_branch_base_sha: ${args.baseSha}`,
    `- operation_id: ${args.operationId}`,
    ``,
    `Implementation of ticket ${args.ticketNumber} is now on PR-B (#${args.issueNumber}); awaiting CI + review at ${args.prUrl}.`,
  ].join("\n");
}

/**
 * The GitHub-path Implement Sub-agent entry point. Drives the eight-
 * step pipeline from implementation branch cut through PR-B opening and
 * the T11 Issue comment, capturing the base SHA at PR open so the audit
 * anchor always references the actual integration-branch tip the
 * implementation branch was cut from.
 *
 * Returns `applied` (envelope + commentBody + PR URL + commit SHA + base
 * SHA + implementation branch) on success, `refused` (typed refusal
 * carrying the specific failing side effect) on any hard failure.
 *
 * Pure types + Zod at the surface — does NOT spawn `gh` or `git`
 * directly. Caller-supplied `shellOut` (tests pass a cassette;
 * production wires the subprocess out of `bin/l3sf.ts`).
 */
export async function proposeT11FromGhPath(
  options: ProposeT11FromGhPathOptions,
): Promise<ProposeT11FromGhPathResult> {
  const operationId = options.operationId ?? `op-gh-t11-${randomUUID()}`;
  const implementationBranch = implementationBranchFor(
    options.ticketNumber,
    options.ticketSlug,
  );

  // 0. Validate the caller's recorded spec/AC versions agree with the
  //    expected versions (when supplied). The envelope's
  //    `implement_analysis` versions MUST equal the spec the T08
  //    approval actually decided on — otherwise the audit log will
  //    reference versions that the approval never declared.
  if (
    options.expectedSpecVersion !== undefined &&
    options.specVersion !== options.expectedSpecVersion
  ) {
    return {
      kind: "refused",
      reason:
        `version mismatch: caller recorded spec_version="${options.specVersion}", ` +
        `but caller's ticket claims "${options.expectedSpecVersion}"`,
    };
  }
  if (
    options.expectedAcceptanceCriteriaVersion !== undefined &&
    options.acceptanceCriteriaVersion !== options.expectedAcceptanceCriteriaVersion
  ) {
    return {
      kind: "refused",
      reason:
        `version mismatch: caller recorded acceptance_criteria_version="${options.acceptanceCriteriaVersion}", ` +
        `but caller's ticket claims "${options.expectedAcceptanceCriteriaVersion}"`,
    };
  }

  // 1. Capture the integration-branch base SHA BEFORE cutting the
  //    implementation branch, so the audit anchor references the
  //    integration tip PR-B was opened against.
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

  // 2. Cut the implementation branch.
  try {
    await options.shellOut(
      `git checkout -b ${implementationBranch} ${options.integrationBranch}`,
    );
  } catch (err) {
    return {
      kind: "refused",
      reason: `git checkout -b ${implementationBranch} ${options.integrationBranch} failed: ${(err as Error).message}`,
    };
  }

  // 3. Stage every implementation file the caller supplied. The seam
  //    passes the relative paths verbatim so `git add` rejects on any
  //    path the repo doesn't have (mirrors `refine-github-path.ts`'s
  //    behavior on the spec path).
  try {
    await options.shellOut(`git add ${options.files.join(" ")}`);
  } catch (err) {
    return {
      kind: "refused",
      reason: `git add ${options.files.join(" ")} failed: ${(err as Error).message}`,
    };
  }

  // 4. Commit the implementation on the new branch. Subject is the
  //    caller's `commitSubject` verbatim — the Implement Sub-agent
  //    decides the wording.
  try {
    await options.shellOut(
      `git commit -m ${shellQuoteSubject(options.commitSubject)}`,
    );
  } catch (err) {
    return {
      kind: "refused",
      reason: `git commit failed: ${(err as Error).message}`,
    };
  }

  // 5. Recover the literal commit SHA via `git rev-parse HEAD`. The
  //    envelope's `implement_analysis.commit_sha` MUST equal this
  //    value — the orchestrator's T11 guard validates the SHA via
  //    `isGitSha` (7-40 hex characters).
  let commitSha: string;
  try {
    const { stdout } = await options.shellOut(`git rev-parse HEAD`);
    commitSha = stdout.trim();
    if (commitSha.length === 0) {
      return {
        kind: "refused",
        reason: `git rev-parse HEAD returned empty stdout`,
      };
    }
  } catch (err) {
    return {
      kind: "refused",
      reason: `git rev-parse HEAD failed: ${(err as Error).message}`,
    };
  }

  // 6. Push the implementation branch to the remote so `gh pr create`
  //    can read it. -u sets upstream so subsequent `git push` is
  //    implicit.
  try {
    await options.shellOut(`git push -u origin ${implementationBranch}`);
  } catch (err) {
    return {
      kind: "refused",
      reason: `git push -u origin ${implementationBranch} failed: ${(err as Error).message}`,
    };
  }

  // 7. Open PR-B against the integration branch. The body + title
  //    strings are exact per ticket 06 AC.
  const prBody =
    `Closes #${options.issueNumber}. Implements ticket ${options.ticketNumber}.`;
  const prTitle =
    `feat: ticket ${options.ticketNumber} v${options.specVersion}`;
  let prUrl: string;
  try {
    const { stdout } = await options.shellOut(
      `gh pr create --repo ${options.repo} ` +
        `--base ${options.integrationBranch} ` +
        `--head ${implementationBranch} ` +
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
    prUrl = parsedPr.url;
  } catch (err) {
    return {
      kind: "refused",
      reason: `gh pr create failed: ${(err as Error).message}`,
    };
  }

  // Build the envelope now that the PR exists. The schema is surfaced
  // so downstream callers (orchestrator-decide.ts) re-parse through the
  // canonical Zod schema before applying T11.
  const envelope = buildT11ImplementEnvelope({
    ticketPath: options.ticketPath,
    operationId,
    commitSha,
    specVersion: options.specVersion,
    acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
    baseSha,
    prUrl,
    implementationBranch,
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

  // 8. Post the T11 announcement Issue comment (SOFT — audit anchor
  //    only; the PR exists by this point).
  const commentBody = buildT11CommentBody({
    specVersion: options.specVersion,
    acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
    prUrl,
    baseSha,
    commitSha,
    operationId,
    implementationBranch,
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
      `issue comment post failed (T11 audit anchor on ${prUrl}); ` +
        `transition still applies`,
    );
  }

  return {
    kind: "applied",
    envelope: validation.data as ImplementEnvelope,
    commentBody,
    prUrl,
    baseSha,
    commitSha,
    implementationBranch,
    warnings,
  };
}