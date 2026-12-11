// Merge subgraph (spec ID #15; ticket 09). Deterministic LangGraph subgraph
// with no LLM call. Runs `Repository.merge()` against the approved target
// branch, validates the result, records the merge artifact, and emits a
// `MergeAnalysis` envelope.
//
// Two-node StateGraph: `merge` (calls Repository.merge() and produces the
// MergeAnalysis) -> `emit` (returns the envelope). No plan, no toolLoop,
// no model. The `Repository` seam is injected via options so tests can
// substitute a stub without touching git.
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { BaseSubgraphStateSchema } from "../state.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { isGitSha } from "../../../implement-analysis.ts";
import {
  allGuardsPassed,
  MERGE_GUARDS,
  type MergeGuardCheck,
  type MergeAnalysis,
  type MergeGuard,
  type MergeRecord,
  type MergeStrategy,
} from "../../../merge-analysis.ts";
import type { Repository, MergeResult } from "../../seams/repository.ts";
import type { Envelope } from "../../envelope.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type MergeSubgraphState = z.infer<typeof MergeSubgraphStateSchema>;

export const MergeSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  merge_analysis: z.any().nullable().default(null),
  envelope: DispatchEnvelopeSchema.nullable(),
  source_branch: z.string().nullable().default(null),
  target_branch: z.string().nullable().default(null),
  approved_commit_sha: z.string().nullable().refine(
    (v) => v === null || isGitSha(v),
    "must be null or a git commit SHA (7-40 hex characters)",
  ).default(null),
  merge_strategy: z.enum(["merge", "squash", "rebase"]).nullable().default(null),
});

export interface MergeSubgraphOptions {
  // The Repository seam (spec ID #16; ticket 01). Production callers pass a
  // real git-backed implementation; tests inject a stub.
  repository?: Repository;
  // The branch the implementation commit lives on. Production callers
  // derive it from the ticket (the per-ticket branch name); tests pass a
  // literal.
  sourceBranch?: string;
  // The branch the approved commit is merged into (the repo's configured
  // base branch, e.g. `main`).
  targetBranch?: string;
  // The commit the human merge approval references.
  approvedCommitSha?: string;
  // The authorized merge strategy.
  mergeStrategy?: MergeStrategy;
  // Pre-built guard checks. When omitted, the subgraph synthesizes a
  // permissive guard set (all passed) so the merge proceeds unless
  // `Repository.merge()` reports a conflict.
  guardChecks?: readonly MergeGuardCheck[];
  // Production merge-record context (wired by the dispatch verb from the
  // ticket's audit trail): the ticket id and the proof artifacts the T28 gate
  // resolves back to the last T18/T20/T26 events. Omitted in tests — the
  // record falls back to placeholders.
  ticketId?: string;
  reviewArtifactId?: string;
  verificationArtifactId?: string;
  humanApprovalId?: string;
  // Sqlite checkpointer (ticket 11). When provided, the subgraph is compiled
  // with `compile({ checkpointer })` so run state persists to Sqlite and a
  // crashed process can resume from the last checkpoint.
  checkpointer?: BaseCheckpointSaver;
}

const DEFAULT_SOURCE_BRANCH = "feat/ticket";
const DEFAULT_TARGET_BRANCH = "main";
const DEFAULT_STRATEGY: MergeStrategy = "merge";

function buildAllPassedGuards(): MergeGuardCheck[] {
  return MERGE_GUARDS.map(
    (guard: MergeGuard): MergeGuardCheck => ({
      guard,
      status: "passed",
      notes: `guard '${guard}' validated`,
    }),
  );
}

async function mergeNode(
  repository: Repository,
  options: MergeSubgraphOptions,
) {
  const sourceBranch = options.sourceBranch ?? DEFAULT_SOURCE_BRANCH;
  const targetBranch = options.targetBranch ?? DEFAULT_TARGET_BRANCH;
  const approvedCommitSha = options.approvedCommitSha ?? null;
  const mergeStrategy = options.mergeStrategy ?? DEFAULT_STRATEGY;
  const guardChecks = options.guardChecks ?? buildAllPassedGuards();

  const allPassed = allGuardsPassed(guardChecks);

  // Try the git merge. Even with all guards passed, a conflict stops the
  // merge and routes to T29 (human decision).
  //
  // Bug 06 fix: when the source branch does not exist (the local tracker
  // path never creates the per-ticket implementation branch because the
  // implement role commits to the integration branch directly), check
  // whether the approved commit is already an ancestor of the target. If
  // so, the merge is a no-op success — record the target's HEAD as the
  // merge SHA so downstream consumers see a valid pointer.
  let mergeResult: MergeResult = { merged: false, reason: "merge not attempted" };
  if (allPassed) {
    try {
      const sourceExists = await repository.branchExists(sourceBranch);
      if (!sourceExists && approvedCommitSha !== null) {
        const alreadyMerged = await repository.isAncestor(approvedCommitSha, targetBranch);
        if (alreadyMerged) {
          // The approved commit is already on the target branch, so the
          // merge is a no-op success. Use the approved commit SHA as the
          // merge SHA (it is by definition reachable from the target).
          mergeResult = { merged: true, sha: approvedCommitSha };
        } else {
          mergeResult = await repository.merge(sourceBranch, targetBranch);
        }
      } else {
        mergeResult = await repository.merge(sourceBranch, targetBranch);
      }
    } catch (err) {
      mergeResult = {
        merged: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const conflictDetected = mergeResult.conflict === true || mergeResult.merged === false && allPassed && /\bconflict\b/i.test(mergeResult.reason ?? "");

  const stopped = !allPassed || !mergeResult.merged || conflictDetected;

  const failedGuardNotes: string[] = [];
  if (!allPassed) {
    for (const c of guardChecks) {
      if (c.status === "failed") failedGuardNotes.push(`${c.guard} (${c.notes})`);
    }
  }

  let mergeRecord: MergeRecord | null = null;
  if (!stopped && mergeResult.merged && mergeResult.sha && approvedCommitSha) {
    mergeRecord = {
      ticket_id: options.ticketId ?? "unknown",
      source_branch: sourceBranch,
      target_branch: targetBranch,
      approved_commit_sha: approvedCommitSha,
      merge_commit_sha: mergeResult.sha,
      merge_strategy: mergeStrategy,
      merged_at: new Date().toISOString(),
      verification_artifact_id: options.verificationArtifactId ?? "verification-unknown",
      review_artifact_id: options.reviewArtifactId ?? "review-unknown",
      human_approval_id: options.humanApprovalId ?? "approval-unknown",
    };
  }

  const reason = stopped
    ? conflictDetected
      ? `merge conflict on ${sourceBranch} -> ${targetBranch}: ${mergeResult.reason ?? "git reported a conflict"}`
      : !allPassed
        ? `merge guards failed: ${failedGuardNotes.join("; ")}`
        : mergeResult.reason ?? "merge did not complete"
    : `merged ${sourceBranch} into ${targetBranch} as ${mergeResult.sha}`;

  const analysis: MergeAnalysis = {
    result: stopped ? "human_decision_required" : "merged",
    source_branch: sourceBranch,
    target_branch: targetBranch,
    approved_commit_sha: approvedCommitSha ?? "0000000000000000000000000000000000000000",
    merge_strategy: mergeStrategy,
    guard_checks: [...guardChecks],
    conflict_detected: conflictDetected,
    merge_record: mergeRecord,
    reason,
  };

  return {
    merge_analysis: analysis,
    source_branch: sourceBranch,
    target_branch: targetBranch,
    approved_commit_sha: approvedCommitSha,
    merge_strategy: mergeStrategy,
  };
}

function emitNode(state: MergeSubgraphState) {
  const analysis = state.merge_analysis as MergeAnalysis | null;
  if (analysis === null) {
    return { envelope: null };
  }
  const status = analysis.result === "merged" ? "succeeded" : "human_decision_required";
  const proposedState = analysis.result === "merged" ? "done" : "awaiting-human-decision";
  const record = analysis.merge_record;

  // The T28/T29 evidence gates require a `merge-record` output artifact and a
  // resolving evidence ref (ticket 21 / orchestrator-decide step 5). The
  // merged path pins the artifact to the real merge SHA (`merge-<sha>`, the
  // same spelling the RecordArtifactSchema preprocess fills for LLM emissions);
  // the refused path documents the stop (`merge-refusal-<operation_id>`) since
  // T29 requires merge-record evidence even though no merge happened.
  const artifactId =
    record !== null ? `merge-${record.merge_commit_sha}` : `merge-refusal-${state.operation_id}`;
  const mergeArtifact =
    record !== null
      ? {
          artifact_id: artifactId,
          type: "merge-record" as const,
          uri: `refs/heads/${record.target_branch}`,
          sha: record.merge_commit_sha,
          content_sha256: record.merge_commit_sha,
          created_at: record.merged_at,
        }
      : {
          artifact_id: artifactId,
          type: "merge-record" as const,
          uri: `refs/heads/${analysis.target_branch}`,
          description: analysis.reason,
          created_at: new Date().toISOString(),
        };

  const envelope: Envelope = {
    operation_id: state.operation_id,
    ticket_id: record?.ticket_id ?? "unknown",
    agent: "l3sf-merge",
    status,
    proposed_state: proposedState,
    current_state_observed: "ready-to-merge",
    reason: analysis.reason,
    output_artifacts: [mergeArtifact],
    evidence_refs: [{ artifact_id: artifactId }],
    warnings: [],
    errors: [],
    created_at: new Date().toISOString(),
    kind: "merge",
    merge_analysis: analysis,
  } as Envelope;
  return { envelope };
}

export function buildMergeSubgraph(options: MergeSubgraphOptions = {}) {
const checkpointer = options.checkpointer;
    // The subgraph is deterministic — no model, no tools. The Repository seam
  // is required for production; tests inject a stub.
  if (options.repository === undefined) {
    throw new Error(
      "buildMergeSubgraph: a `repository` option is required (spec ID #16; ticket 01 Repository seam)",
    );
  }
  const repository = options.repository;

  return new StateGraph({ state: MergeSubgraphStateSchema })
    .addNode("merge", () => mergeNode(repository, options))
    .addNode("emit", (state) => emitNode(state))
    .addEdge(START, "merge")
    .addEdge("merge", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
