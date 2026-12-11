// GitHub tracker T10 (reject refinement) dispatch entry (ticket 04 —
// l3sf-github-tracker). Consumes the typed `readPrReviewState` from
// ticket 01 (lib/engine/seams/repository-gh.ts) and, when the PR is
// closed without being merged (`closed_without_merge`), proposes a
// `human_gate` envelope that drives the T10 transition
// (`spec-awaiting-human` → `wontfix`).
//
// Why a separate seam: the workflow `dispatch` verb resolves the role
// from the ticket's current state via `roleForState`; `spec-awaiting-
// human` has no dispatchable role (human-gate states). The GitHub
// tracker poll is the engine-side counterpart to `l3sf answer-gate`: it
// reads PR-A's review state via `gh`, mirrors the close event into a
// `human_gate` envelope, and runs the same `decide()` procedure the
// answer-gate verb uses. Tickets 02 (T08 merge), 03 (T09 changes),
// 04 (T10 reject — this file) share this seam shape but read different
// `PrReviewState` values; each ticket ships its own dispatch arm.
//
// T10 trigger: PR-A's `state === "CLOSED"` AND `mergedAt === null`. A
// MERGED PR (which GitHub also closes) keeps `mergedAt` non-null and
// stays on the T08 path (ticket 02) — the dispatch entry below refuses
// T10 with `no_transition` so the T08 arm owns it.
//
// The Issue comment records T-number, decision, exact spec/AC versions,
// PR URL (for traceability back to PR-A), and operation_id. Posted via
// `gh issue comment <n> --body <body>` through the injected `shellOut`.
//
// The spec branch is NOT deleted on this path. Close-without-merge
// leaves it for human cleanup — L3SF never issues
// `git push origin --delete <branch>` for the T10 arm. The T08 arm
// (ticket 02) owns the branch-deletion step; the T10 seam is purely
// transition + audit anchor.
//
// Pure types + Zod only at the surface; `decide()` lives in
// `lib/orchestrator-decide.ts` and is invoked by callers that apply the
// proposal (this seam returns the envelope as data — the caller decides
// whether to run `decide`, persist the transition, and post the audit
// comment).
import { createHash, randomUUID } from "node:crypto";

import {
  readPrReviewState,
  type PrReviewRefusal,
  type PrReviewState,
} from "./repository-gh.ts";
import type { HumanGateApproval } from "../envelope_impl/schemas.ts";
import type { HumanGateEnvelope } from "../envelope_impl/schemas.ts";
import {
  type Decision,
} from "../../orchestrator-decide.ts";
import { parseTicketContent, writeTicketAtomically } from "../../ticket-file.ts";
import { decide } from "../../orchestrator-decide.ts";
import { postGhIssueComment } from "./github-tracker-comment.ts";

/** The shellOut contract this seam relies on (matches `readPrReviewState`). */
export interface GitHubTrackerT10ShellOut {
  (cmd: string): Promise<{ stdout: string }>;
}

/** The spec metadata the audit comment must reference (exact versions being rejected). */
export interface T10SpecMetadata {
  readonly spec_version: string;
  readonly acceptance_criteria_version: string;
}

/** What the caller passes into the dispatch entry. */
export interface DispatchGitHubTrackerT10Input {
  readonly issueNumber: number;
  /** `owner/repo` slug — passed through to `gh pr view`. */
  readonly repo: string;
  readonly specMetadata: T10SpecMetadata;
  readonly shellOut: GitHubTrackerT10ShellOut;
  /** Optional deterministic override (tests pin this; production derives from `randomUUID`). */
  readonly operationId?: string;
}

/** The dispatch entry's outcome. The caller branches on `kind` to apply / skip / log. */
export type GitHubTrackerT10Outcome =
  | {
      kind: "t10_proposed";
      envelope: HumanGateEnvelope;
      /** The body the caller passes to `gh issue comment <n> --body <commentBody>`. */
      commentBody: string;
      /** PR URL recorded for traceability back to PR-A. */
      prUrl: string;
    }
  | {
      kind: "no_transition";
      /** The actual review state the seam saw — useful for dispatch logs. */
      reason: PrReviewState;
    }
  | {
      kind: "refused";
      refusal: PrReviewRefusal;
    };

/**
 * Dispatch entry: read PR review state, propose a T10 envelope when the
 * PR is closed WITHOUT being merged.
 *
 *   - `t10_proposed` — apply the envelope, persist the transition, post
 *     the audit-anchor comment. The spec branch is left for human
 *     cleanup (L3SF does NOT delete it on this path).
 *   - `no_transition` — skip; another dispatch tick will see the next
 *     state. A MERGED PR that GitHub closed returns
 *     `reason: "approved"` here so the T08 arm (ticket 02) owns the
 *     merge-event branch.
 *   - `refused` — `gh` returned an unexpected shape; log and skip.
 */
export async function dispatchGitHubTrackerT10(
  input: DispatchGitHubTrackerT10Input,
): Promise<GitHubTrackerT10Outcome> {
  const reviewState = await readPrReviewState(
    input.issueNumber,
    input.repo,
    { shellOut: input.shellOut },
  );

  if (typeof reviewState === "object") {
    // PrReviewRefusal is the only object variant `readPrReviewState` returns.
    return { kind: "refused", refusal: reviewState };
  }

  if (reviewState !== "closed_without_merge") {
    // approved → T08 (ticket 02); changes_requested → T09 (ticket 03);
    // pending → no transition on this tick. The T10 arm only fires
    // when a reviewer closed PR-A without merging — the "human
    // rejected the spec" signal.
    return { kind: "no_transition", reason: reviewState };
  }

  const operationId =
    input.operationId ?? `op-gh-t10-${randomUUID()}`;
  const prUrl = `https://github.com/${input.repo}/pull/${input.issueNumber}`;

  const envelope = buildT10Envelope({
    ticketPath: `${input.repo}#${input.issueNumber}`,
    issueNumber: input.issueNumber,
    repo: input.repo,
    specMetadata: input.specMetadata,
    prUrl,
    operationId,
  });

  const commentBody = buildT10AuditCommentBody({
    specVersion: input.specMetadata.spec_version,
    acceptanceCriteriaVersion: input.specMetadata.acceptance_criteria_version,
    prUrl,
    operationId: envelope.operation_id,
  });

  return { kind: "t10_proposed", envelope, commentBody, prUrl };
}

/**
 * Builds the T10 `human_gate` envelope. Pure function — the only place
 * the spec-gate fields are populated for a GitHub-tracker-driven T10.
 * The envelope is shaped so the existing `decide()` step 9d guard
 * accepts it (refine_approval populated, decision ∈ T10's allowed set,
 * spec_version and acceptance_criteria_version non-empty).
 */
export function buildT10Envelope(args: {
  /** Ticket identifier — the Issue URL slug `owner/repo#<n>` (matches the GH tracker convention). */
  ticketPath: string;
  issueNumber: number;
  repo: string;
  specMetadata: T10SpecMetadata;
  /** PR URL recorded on the envelope's `rationale` for audit traceability. */
  prUrl: string;
  operationId: string;
}): HumanGateEnvelope {
  const ts = new Date().toISOString();
  const approval: HumanGateApproval = {
    decision: "reject",
    spec_version: args.specMetadata.spec_version,
    acceptance_criteria_version: args.specMetadata.acceptance_criteria_version,
    // PR-A's URL is the audit anchor for the close-without-merge event;
    // the engine does NOT reproduce reviewer prose — the close event
    // itself is the signal, not free-form text. The PR URL rides on
    // the rationale so the audit trail can trace the close back to
    // PR-A without copying reviewer text.
    rationale:
      `PR #${args.issueNumber} closed without merge on ${args.repo}: ${args.prUrl}`,
  };
  // The engine's step 8 guard (orchestrator-decide.ts) requires an
  // explicit `approval` artifact for human-gate transitions. The
  // approval's payload mirrors the `human_gate` envelope's decision so
  // the artifact's `content_sha256` is a real SHA-256 of the decision,
  // not a placeholder — same shape `answer-gate` builds.
  const artifactId = `artifact-t10-${args.issueNumber}-${randomUUID()}`;
  const approvalPayload = JSON.stringify({
    transition: "T10",
    decision: approval.decision,
    spec_version: approval.spec_version,
    acceptance_criteria_version: approval.acceptance_criteria_version,
    rationale: approval.rationale,
    operation_id: args.operationId,
    ticket: args.ticketPath,
    decided_at: ts,
  });
  return {
    kind: "human_gate",
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "l3sf-github-tracker-t10",
    status: "succeeded",
    proposed_state: "wontfix",
    current_state_observed: "spec-awaiting-human",
    // The envelope's `reason` is the engine-side prose the audit event
    // rides on; the bound spec/AC versions are appended by the
    // orchestrator at step 9d (transitionReason), so we keep this
    // minimal.
    reason: `T10: PR closed without merge; routing spec to wontfix`,
    output_artifacts: [
      {
        artifact_id: artifactId,
        type: "approval",
        uri: `inline://github-tracker-t10/${args.ticketPath}`,
        content_sha256: createHash("sha256")
          .update(approvalPayload)
          .digest("hex"),
        created_at: ts,
      },
    ],
    evidence_refs: [{ artifact_id: artifactId }],
    warnings: [],
    errors: [],
    created_at: ts,
    refine_approval: approval,
  };
}

/**
 * Builds the T10 Issue comment body (the audit anchor). Per ticket 04:
 * T-number, decision, exact spec/AC versions, PR URL (for traceability
 * back to PR-A), and operation_id. Posted via
 * `gh issue comment <n> --body <body>`.
 */
export function buildT10AuditCommentBody(args: {
  specVersion: string;
  acceptanceCriteriaVersion: string;
  prUrl: string;
  operationId: string;
}): string {
  return [
    "## T10 (reject) — PR closed without merge; spec rejected",
    "",
    "- transition: T10 (spec-awaiting-human → wontfix)",
    `- decision: reject`,
    `- spec_version: ${args.specVersion}`,
    `- acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `- pr_url: ${args.prUrl}`,
    `- operation_id: ${args.operationId}`,
    "",
    "Spec branch is left for human cleanup (L3SF does NOT auto-delete on the T10 path).",
  ].join("\n");
}

/**
 * Posts the T10 audit-anchor Issue comment via
 * `gh issue comment <n> --body <body>`. Caller-supplied `shellOut` —
 * tests pass a cassette; production wires the real `gh` subprocess.
 */
export async function postT10AuditAnchor(args: {
  issueNumber: number;
  repo: string;
  body: string;
  shellOut: GitHubTrackerT10ShellOut;
}): Promise<void> {
  // Migrated to the shared `postGhIssueComment` seam
  // (`github-tracker-comment.ts`) — ticket 11. The seam's `strict` mode
  // preserves the throw-on-failure contract: a `gh` failure propagates
  // and the dispatch entry surfaces the typed refusal.
  await postGhIssueComment({
    issueNumber: args.issueNumber,
    repo: args.repo,
    body: args.body,
    shellOut: args.shellOut,
    mode: "strict",
  });
}

/**
 * Applies the T10 transition: re-reads the ticket from disk, runs
 * `decide()` against the envelope, and persists the resulting draft
 * atomically. Returns the typed `Decision` so callers can branch on
 * `kind` ("transition" or "rejection"). Atomicity is the per-ticket
 * `flock`'s job — the caller wraps this in `withTicketLock` (or the
 * existing dispatch-entry plumbing for ticket 04's integration).
 *
 * The spec branch is NOT deleted here. The T10 path is purely
 * transition + audit anchor; branch cleanup is a human action. L3SF
 * never invokes `git push origin --delete` from this file.
 */
export async function applyT10Transition(args: {
  ticketPath: string;
  envelope: HumanGateEnvelope;
  actor: { actorType: "agent" | "human"; actorId: string };
  generateEventId: () => string;
  timestamp?: string;
}): Promise<Decision> {
  const content = await (await import("node:fs/promises")).readFile(
    args.ticketPath,
    "utf8",
  );
  const ticket = parseTicketContent(args.ticketPath, content);
  const decision = decide({
    envelope: args.envelope,
    ticket,
    actor: args.actor,
    timestamp: args.timestamp ?? new Date().toISOString(),
    generateEventId: args.generateEventId,
  });
  if (decision.kind === "transition") {
    await writeTicketAtomically(args.ticketPath, decision.newDraft);
  }
  return decision;
}