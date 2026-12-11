// Production runtime for `l3sf answer-gate` on the GitHub-tracker path
// (ticket 20 — l3sf-as-harness). Closes the deferred gap at
// `lib/intake-runtime.ts:37-39` (the comment in `intake-runtime.ts`
// notes the GitHub case is not wired today; this runtime is that
// wiring).
//
// The runtime mirrors `lib/intake-runtime.ts`'s `runProductionIntake`
// shape:
//
//   1. Read the Issue context via `gh issue view --json title,body,number`
//      (Issue body carries the `ticket_path` the runtime resolves
//      against the local file system, plus `spec_version` /
//      `acceptance_criteria_version` for the audit anchor).
//   2. Look up the ticket by `ticket_path` via the shared
//      `readTicketFromEntry` helper (same path the local runtime
//      uses; the file-system read is what links the GH-tracker view
//      to the local markdown source of truth).
//   3. Look up the PR URL + head SHA via `gh pr view --json url,headRefOid`
//      (audit anchor needs both: the URL for traceability, the SHA
//      for the `commit_sha` field).
//   4. Build the audit-anchor body and run `answerGateUnderLock` for
//      the typed transition (T08 / T09 / T10 / T24 / T25 / T26 / T27
//      per `routeFor`).
//   5. Post the audit-anchor Issue comment via the shared
//      `postGhIssueComment` seam (`lib/engine/seams/github-tracker-comment.ts`).
//      Comment-post failure is SOFT — the transition still applies.
//
// The runtime reuses:
//   - `answerGateUnderLock` from `lib/engine/verbs/answer-gate.ts`
//     (the locked transition path the local verb uses)
//   - `findTicketByNN` / `readTicketFromEntry` from
//     `lib/engine/ticket-index.ts` (the shared ticket lookup)
//   - `provideDecisionViaMenu` from ticket 19 (when the caller does
//     NOT pre-supply a decision; otherwise the supplied decision is
//     forwarded directly)
//
// Pure types + Zod only — no runtime dependency on LangGraph or
// Vercel AI SDK. The `shellOut` dependency mirrors
// `intake-fetch.ts: FetchDependencies.shellOut` and the dispatch
// arms' shape.
import { randomUUID } from "node:crypto";

import { answerGateUnderLock } from "./engine/verbs/answer-gate.ts";
import {
  readTicketFromEntry,
  type TicketFileEntry,
} from "./engine/ticket-index.ts";
import {
  postGhIssueComment,
  type GhCommentShellOut,
} from "./engine/seams/github-tracker-comment.ts";
import type { HumanGateDecision } from "./refine-analysis.ts";
import type { TicketState } from "./state-machine.ts";

// Local Zod schema for the `gh issue view --json title,body,number <n>`
// payload the runtime reads to recover the Issue body. Kept narrow on
// purpose: this runtime only cares about the body (which carries the
// `ticket_path` metadata the runtime resolves).
import { z } from "zod";

const IssueViewSchema = z.object({
  title: z.string(),
  body: z.string(),
  number: z.number(),
});

/** Inputs the production runtime accepts. Mirrors the local
 *  `runProductionIntake` shape minus the file-system fetch (the GH
 *  path reads via `gh issue view` instead). */
export interface ProductionAnswerGateOptions {
  readonly issueNumber: number;
  /** `owner/repo` slug — passed through to `gh issue view` /
   *  `gh pr view` / `gh issue comment`. */
  readonly repo: string;
  /** The repo's working directory (for `readTicketFromEntry`). */
  readonly cwd: string;
  /** Feature slug the ticket lives under — required so the runtime
   *  can build the `TicketFileEntry` shape `readTicketFromEntry`
   *  consumes. */
  readonly feature: string;
  /** Optional pre-supplied decision. When omitted the runtime
   *  renders the menu via ticket 19's `provideDecisionViaMenu`
   *  helper — but the production verb's CLI wiring lives outside
   *  this module; the runtime here expects a decision (the CLI
   *  verb calls `provideDecisionViaMenu` first, then forwards the
   *  picked decision to this runtime). */
  readonly decision?: HumanGateDecision;
  /** Cassette or live subprocess hook. */
  readonly shellOut: GhCommentShellOut;
}

/** The runtime's discriminated outcome. Mirrors `GateOutcome` from
 *  `lib/engine/verbs/answer-gate.ts` plus a `warnings` field the GH
 *  runtime adds for soft-fail audit-anchor post failures. */
export type ProductionAnswerGateResult =
  | {
      readonly kind: "applied";
      readonly transitionId: string;
      readonly fromState: TicketState;
      readonly toState: TicketState;
      readonly reason: string;
      readonly warnings: readonly string[];
    }
  | {
      readonly kind: "refused";
      readonly reason: string;
    };

// Tiny interface used to recover the GH-tracker metadata the runtime
// resolves from the Issue body. The body carries a small metadata
// block at the top (added by the GH-tracker's intake path); we need
// `ticket_path` (for the local file lookup) plus the spec/AC versions
// the audit anchor carries.
interface GhTrackerIssueMetadata {
  readonly ticketPath: string;
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
}

function extractGhTrackerMetadataFromIssueBody(
  body: string,
): GhTrackerIssueMetadata | null {
  let ticketPath: string | null = null;
  let specVersion = "";
  let acceptanceCriteriaVersion = "";
  for (const line of body.split("\n")) {
    const tp = /^ticket_path\s*:\s*(.+?)\s*$/.exec(line);
    if (tp !== null && tp[1] !== undefined) ticketPath = tp[1];
    const sv = /^spec_version\s*:\s*(.+?)\s*$/.exec(line);
    if (sv !== null && sv[1] !== undefined) specVersion = sv[1];
    const acv = /^acceptance_criteria_version\s*:\s*(.+?)\s*$/.exec(line);
    if (acv !== null && acv[1] !== undefined) acceptanceCriteriaVersion = acv[1];
  }
  if (ticketPath === null) return null;
  return { ticketPath, specVersion, acceptanceCriteriaVersion };
}

// Local Zod schema for `gh pr view --json url,headRefOid <n>`. The
// PR URL is the audit anchor on the human_gate envelope's rationale;
// the head SHA is the `commit_sha` the audit comment records.
const PrViewSchema = z.object({
  url: z.string().min(1),
  headRefOid: z.string().min(7),
});

/** The production runtime for `l3sf answer-gate` on the GH path.
 *  See module header for the five-step pipeline. */
export async function runProductionAnswerGate(
  opts: ProductionAnswerGateOptions,
): Promise<ProductionAnswerGateResult> {
  // 1. Read the Issue context.
  const issueCmd =
    `gh issue view --repo ${opts.repo} --json title,body,number ${opts.issueNumber}`;
  let issueView;
  try {
    const { stdout } = await opts.shellOut(issueCmd);
    issueView = IssueViewSchema.parse(JSON.parse(stdout));
  } catch (err) {
    return {
      kind: "refused",
      reason: `gh issue view returned unexpected shape: ${(err as Error).message}`,
    };
  }

  // 2. Resolve the local ticket path the Issue body points at, and
  // recover the spec / acceptance-criteria versions the GH-tracker's
  // intake path stamps on the Issue body. The runtime reads BOTH from
  // the Issue body so it doesn't have to re-parse the local ticket
  // file's frontmatter (the GH-tracker's intake path is the producer
  // of that metadata — see ticket 02's rationale on the audit anchor).
  const metadata = extractGhTrackerMetadataFromIssueBody(issueView.body);
  if (metadata === null) {
    return {
      kind: "refused",
      reason:
        `Issue body for #${opts.issueNumber} does not carry a 'ticket_path: ...' line; ` +
        `the GH-tracker intake path is the producer of that metadata`,
    };
  }
  const { ticketPath, specVersion, acceptanceCriteriaVersion } = metadata;

  // 3. Read the local ticket file via the shared index helper. The
  // runtime reads the file so the locked-transition path can mutate
  // it; the metadata on the Issue body is the audit anchor's source
  // of truth, NOT the file (the file may be stale; the GH body is
  // what the human reviewed).
  const entry: TicketFileEntry = {
    feature: opts.feature,
    nn: opts.issueNumber.toString().padStart(2, "0"),
    slug: ticketPath.split("/").pop()?.replace(/^\d+-/, "").replace(/\.md$/, "") ?? "",
    absolutePath: `${opts.cwd}/${ticketPath}`,
    relativePath: ticketPath,
  };
  try {
    await readTicketFromEntry(entry);
  } catch (err) {
    return {
      kind: "refused",
      reason: `failed to read ticket file at ${ticketPath}: ${(err as Error).message}`,
    };
  }

  // 4. Look up the PR URL + head SHA for the audit anchor.
  const prCmd =
    `gh pr view --repo ${opts.repo} --json url,headRefOid ${opts.issueNumber}`;
  let prView;
  try {
    const { stdout } = await opts.shellOut(prCmd);
    prView = PrViewSchema.parse(JSON.parse(stdout));
  } catch (err) {
    return {
      kind: "refused",
      reason: `gh pr view returned unexpected shape: ${(err as Error).message}`,
    };
  }

  // 5. Build the locked-transition arguments + the audit anchor.
  const operationId = `op-gh-answer-gate-${randomUUID()}`;
  const rationale =
    `human gate decision via l3sf answer-gate on PR-B #${opts.issueNumber}: ` +
    `${prView.url} (head ${prView.headRefOid})`;

  if (opts.decision === undefined) {
    return {
      kind: "refused",
      reason:
        `runProductionAnswerGate requires a pre-supplied decision; ` +
        `call provideDecisionViaMenu (ticket 19) before invoking the runtime`,
    };
  }

  const outcome = await answerGateUnderLock({
    ticketPath: entry.absolutePath,
    decision: opts.decision,
    rationale,
    specVersion,
    acceptanceCriteriaVersion,
  });

  if (outcome.kind === "refused") {
    return {
      kind: "refused",
      reason: outcome.message,
    };
  }

  // 6. Post the audit-anchor Issue comment (SOFT).
  const auditAnchor = buildAuditAnchorBody({
    transitionId: outcome.transitionId,
    decision: opts.decision,
    commitSha: prView.headRefOid,
    specVersion,
    acceptanceCriteriaVersion,
    operationId,
    prUrl: prView.url,
  });
  const commentResult = await postGhIssueComment({
    issueNumber: opts.issueNumber,
    repo: opts.repo,
    body: auditAnchor,
    shellOut: opts.shellOut,
  });

  const warnings: string[] = [];
  if (!commentResult.ok) {
    warnings.push(
      `issue comment post failed (${outcome.transitionId} audit anchor on ${prView.url}); ` +
        `transition still applies`,
    );
  }

  return {
    kind: "applied",
    transitionId: outcome.transitionId,
    fromState: outcome.fromState as TicketState,
    toState: outcome.toState as TicketState,
    reason: outcome.reason,
    warnings,
  };
}

// Imports the parsed-ticket shape so the runtime can read the spec/AC
// versions the local file carries. The `ParsedTicket` interface lives
// in `lib/ticket-file.ts`; the GH-runtime only needs the version
// fields, so a structural subtype is enough.
// (No direct ParsedTicket usage in this module — the version
//  recovery lives on the Issue body via
//  `extractGhTrackerMetadataFromIssueBody`.)

/** The audit-anchor comment body. Carries: T-number, decision,
 *  `commit_sha` (the PR-B head SHA), `spec_version`,
 *  `acceptance_criteria_version`, `operation_id`, and the PR URL.
 *  Format mirrors the dispatch-arm audit comments (tickets 02/03/04/
 *  06/07/08/09/10). */
function buildAuditAnchorBody(args: {
  transitionId: string;
  decision: HumanGateDecision;
  commitSha: string;
  specVersion: string;
  acceptanceCriteriaVersion: string;
  operationId: string;
  prUrl: string;
}): string {
  return [
    `## ${args.transitionId} (human gate) — l3sf answer-gate applied`,
    ``,
    `- transition: ${args.transitionId}`,
    `- decision: ${args.decision}`,
    `- commit_sha: ${args.commitSha}`,
    `- spec_version: ${args.specVersion}`,
    `- acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `- pr_url: ${args.prUrl}`,
    `- operation_id: ${args.operationId}`,
  ].join("\n");
}