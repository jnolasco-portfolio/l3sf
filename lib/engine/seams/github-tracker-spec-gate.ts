// GitHub tracker spec-gate dispatch entry (ticket 03 — l3sf-github-tracker).
//
// Consumes the typed `readPrReviewState` from ticket 01 (lib/engine/seams/
// repository-gh.ts) and, when the latest non-dismissed review is
// `CHANGES_REQUESTED`, proposes a `human_gate` envelope that drives the
// T09 transition (`spec-awaiting-human` → `ready-to-spec`).
//
// Why a separate seam: the workflow `dispatch` verb resolves the role from
// the ticket's current state via `roleForState`; `spec-awaiting-human` has
// no dispatchable role (human-gate states). The GitHub tracker poll is
// the engine-side counterpart to `l3sf answer-gate`: it reads PR-A's review
// state via `gh`, mirrors the decision into a `human_gate` envelope, and
// runs the same `decide()` procedure the answer-gate verb uses. Tickets
// 02 (T08 merge), 04 (T10 reject) share this seam shape but read different
// `PrReviewState` values; this module ships only the T09 arm.
//
// PR review rationale is LINKED, NOT COPIED. The reviewer writes their
// rationale on the PR (where it has line context); the Issue comment is
// the audit anchor only — T-number, decision, exact spec/AC versions,
// PR review URL, and operation_id. Reviewer prose never crosses into
// the ticket or the audit log via this path.
//
// Dismissed reviews are ignored by `readPrReviewState`'s filter — it
// returns the latest non-dismissed entry, so a `DISMISSED` review is
// never the deciding slot.
//
// Pure types + Zod only at the surface; `decide()` lives in
// `lib/orchestrator-decide.ts` and is invoked by callers that apply the
// proposal (this seam returns the envelope as data — the caller decides
// whether to run `decide`, persist the transition, and post the audit
// comment).
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { decide, type Decision } from "../../orchestrator-decide.ts";
import {
  parseTicketContent,
  withTicketLock,
  writeTicketAtomically,
} from "../../ticket-file.ts";
import { readPrReviewState, type PrReviewRefusal, type PrReviewState } from "./repository-gh.ts";
import type { HumanGateApproval } from "../envelope_impl/schemas.ts";
import type { HumanGateEnvelope } from "../envelope_impl/schemas.ts";
import type { OutputArtifact } from "../envelope_impl/schemas.ts";
import { postGhIssueComment } from "./github-tracker-comment.ts";

/** The shellOut contract this seam relies on (matches `readPrReviewState`). */
export interface GitHubTrackerSpecGateShellOut {
  (cmd: string): Promise<{ stdout: string }>;
}

/** The spec metadata the audit comment must reference (exact versions being asked to revise). */
export interface SpecGateSpecMetadata {
  readonly spec_version: string;
  readonly acceptance_criteria_version: string;
}

/** What the caller passes into the dispatch entry. */
export interface DispatchGitHubTrackerSpecGateInput {
  readonly issueNumber: number;
  /** `owner/repo` slug — passed through to `gh pr view`. */
  readonly repo: string;
  readonly specMetadata: SpecGateSpecMetadata;
  /** The URL of the PR review (e.g. `https://github.com/owner/repo/pull/N#pullrequestreview-M`). Linked, never copied. */
  readonly prReviewUrl: string;
  readonly shellOut: GitHubTrackerSpecGateShellOut;
  /** Optional deterministic override (tests pin this; production derives from `randomUUID`). */
  readonly operationId?: string;
}

/** The dispatch entry's outcome. The caller branches on `kind` to apply / skip / log. */
export type GitHubTrackerSpecGateOutcome =
  | {
      kind: "t09_proposed";
      envelope: HumanGateEnvelope;
      /** The body the caller passes to `gh issue comment <n> --body <commentBody>`. */
      commentBody: string;
    }
  | {
      kind: "no_transition";
      reason: PrReviewState;
    }
  | {
      kind: "refused";
      refusal: PrReviewRefusal;
    };

/**
 * Dispatch entry: read PR review state, propose a T09 envelope when the
 * latest non-dismissed review is `CHANGES_REQUESTED`. The caller applies
 * the proposal via the existing `decide()` procedure (orchestrator-decide.ts)
 * and posts the audit-anchor comment via `gh issue comment <n> --body <body>`.
 *
 * Returns a typed outcome so callers can branch deterministically:
 * - `t09_proposed` — apply the envelope, persist the transition, post the comment
 * - `no_transition` — skip; another dispatch tick will see the next state
 * - `refused` — `gh` returned an unexpected shape; log and skip
 */
export async function dispatchGitHubTrackerSpecGate(
  input: DispatchGitHubTrackerSpecGateInput,
): Promise<GitHubTrackerSpecGateOutcome> {
  const reviewState = await readPrReviewState(
    input.issueNumber,
    input.repo,
    { shellOut: input.shellOut },
  );

  if (typeof reviewState === "object") {
    // PrReviewRefusal is the only object variant `readPrReviewState` returns.
    return { kind: "refused", refusal: reviewState };
  }

  if (reviewState !== "changes_requested") {
    // approved → T08 (ticket 02); closed_without_merge / pending → no
    // transition on this tick. Tickets 02/04 own the T08/T10 arms; this
    // seam ships only the T09 arm.
    return { kind: "no_transition", reason: reviewState };
  }

  const envelope = buildT09Envelope({
    ticketPath: `${input.repo}#${input.issueNumber}`,
    issueNumber: input.issueNumber,
    repo: input.repo,
    specMetadata: input.specMetadata,
    prReviewUrl: input.prReviewUrl,
    operationId: input.operationId ?? `op-gh-t09-${randomUUID()}`,
  });

  const commentBody = buildT09AuditCommentBody({
    specVersion: input.specMetadata.spec_version,
    acceptanceCriteriaVersion: input.specMetadata.acceptance_criteria_version,
    prReviewUrl: input.prReviewUrl,
    operationId: envelope.operation_id,
  });

  return { kind: "t09_proposed", envelope, commentBody };
}

/**
 * Builds the T09 `human_gate` envelope. Pure function — the only place the
 * spec-gate fields are populated for a GitHub-tracker-driven T09. The
 * envelope is shaped so the existing `decide()` step 9d guard accepts it
 * (refine_approval populated, decision ∈ T09's allowed set, spec_version
 * and acceptance_criteria_version non-empty).
 */
export function buildT09Envelope(args: {
  /** Ticket identifier — the Issue URL slug `owner/repo#<n>` (matches the GH tracker convention). */
  ticketPath: string;
  issueNumber: number;
  repo: string;
  specMetadata: SpecGateSpecMetadata;
  prReviewUrl: string;
  operationId: string;
}): HumanGateEnvelope {
  const ts = new Date().toISOString();
  const approval: HumanGateApproval = {
    decision: "request_changes",
    spec_version: args.specMetadata.spec_version,
    acceptance_criteria_version: args.specMetadata.acceptance_criteria_version,
    // PR review rationale is LINKED, NOT COPIED. The engine never
    // reproduces the reviewer's prose — reviewers read the rationale on
    // the PR where it has line context. The envelope's `rationale` is the
    // PR review URL so the audit event always carries the link back.
    rationale: args.prReviewUrl,
  };
  // T09 requires a `human_approval` artifact per
  // `orchestrator-decide.ts:TRANSITION_POLICY.T09.requiresHumanApproval`.
  // The artifact's `content_sha256` is a real SHA-256 of the
  // (decision, versions, prReviewUrl) payload so the audit trail binds
  // the artifact to the exact decision being recorded.
  const approvalPayload = JSON.stringify({
    decision: approval.decision,
    spec_version: approval.spec_version,
    acceptance_criteria_version: approval.acceptance_criteria_version,
    pr_review_url: args.prReviewUrl,
    operation_id: args.operationId,
    decided_at: ts,
  });
  const approvalArtifact: OutputArtifact = {
    artifact_id: `artifact-gh-t09-${randomUUID()}`,
    type: "approval",
    uri: `inline://github-tracker-spec-gate/${args.repo}#${args.issueNumber}`,
    content_sha256: createHash("sha256").update(approvalPayload).digest("hex"),
    created_at: ts,
  };
  return {
    kind: "human_gate",
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "l3sf-github-tracker-spec-gate",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "spec-awaiting-human",
    // The envelope's `reason` is the engine-side prose the audit event
    // rides on; the bound spec/AC versions are appended by the orchestrator
    // at step 9d (transitionReason), so we keep this minimal.
    reason: `T09: review on PR requested changes; routing spec back to refine`,
    output_artifacts: [approvalArtifact],
    // evidence_refs carries the PR review URL via the seam's
    // `rationale`; downstream consumers (review/verify) resolve the
    // artifact by id, not by URL, so the link surfaces in the audit
    // event's reason, not as a separate artifact.
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: ts,
    refine_approval: approval,
  };
}

/**
 * Builds the T09 Issue comment body (the audit anchor). Per ticket 03:
 * T-number, decision, exact spec/AC versions, PR review URL (linked, not
 * copied), operation_id. Posted via `gh issue comment <n> --body <body>`.
 */
export function buildT09AuditCommentBody(args: {
  specVersion: string;
  acceptanceCriteriaVersion: string;
  prReviewUrl: string;
  operationId: string;
}): string {
  return [
    "## T09 (request_changes) — spec re-opened for refinement",
    "",
    "- transition: T09 (spec-awaiting-human → ready-to-spec)",
    `- decision: request_changes`,
    `- spec_version: ${args.specVersion}`,
    `- acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `- operation_id: ${args.operationId}`,
    "",
    "Reviewer rationale (linked, not copied):",
    args.prReviewUrl,
  ].join("\n");
}

/**
 * Apply a T09 envelope to the ticket file: runs the same `decide()`
 * procedure the answer-gate verb uses, persists the new ticket state
 * (`ready-to-spec`) and the appended T09 audit event under the per-ticket
 * `flock`. Returns the typed `Decision` so callers can branch on
 * `transition` / `rejection`.
 *
 * The caller is responsible for first calling `dispatchGitHubTrackerSpecGate`
 * to obtain the envelope; this function only handles application.
 */
export async function applyT09Transition(args: {
  ticketPath: string;
  envelope: HumanGateEnvelope;
}): Promise<Decision> {
  return await withTicketLock(args.ticketPath, async () => {
    const content = await readFile(args.ticketPath, "utf8");
    const ticket = parseTicketContent(args.ticketPath, content);
    const counter = { value: 0 };
    const ts = new Date().toISOString();
    const decision = decide({
      envelope: args.envelope,
      ticket,
      actor: { actorType: "agent", actorId: "l3sf-github-tracker-spec-gate" },
      timestamp: ts,
      generateEventId: () => `evt-gh-t09-${(counter.value += 1).toString().padStart(4, "0")}`,
    });
    if (decision.kind === "transition") {
      await writeTicketAtomically(args.ticketPath, decision.newDraft);
    }
    return decision;
  });
}

/**
 * Posts the T09 audit-anchor Issue comment via `gh issue comment <n>
 * --body <body>`. The comment is the audit anchor only — the reviewer's
 * rationale lives on the PR (where it has line context) and is referenced
 * via URL, never copied. Posting failures are surfaced by `shellOut` so
 * callers can decide whether to retry (today: the GitHub-tracker poll
 * logs the failure and re-tries on the next tick).
 */
export async function postT09AuditAnchor(args: {
  issueNumber: number;
  repo: string;
  body: string;
  shellOut: GitHubTrackerSpecGateShellOut;
}): Promise<void> {
  // Migrated to the shared `postGhIssueComment` seam
  // (`github-tracker-comment.ts`) — ticket 11. The seam's `strict` mode
  // preserves the throw-on-failure contract: a `gh` failure propagates
  // and the dispatch entry retries on the next tick.
  await postGhIssueComment({
    issueNumber: args.issueNumber,
    repo: args.repo,
    body: args.body,
    shellOut: args.shellOut,
    mode: "strict",
  });
}

/** (Migration note: ticket 11 migrated the inline `shellEscape` helper
 *  + the `postT09AuditAnchor` body above to the shared `postGhIssueComment`
 *  seam in `github-tracker-comment.ts`. The inline shellEscape helper is
 *  no longer used.) */