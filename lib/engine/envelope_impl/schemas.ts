import { z, type ZodType } from "zod";

import {
  HUMAN_GATE_DECISIONS,
  REFINEMENT_DECISIONS,
  SPEC_ELEMENTS,
} from "../../refine-analysis.ts";
import { isGitSha } from "../../implement-analysis.ts";
import { CI_FAILURE_CLASSIFICATIONS } from "../../ci-classification.ts";

export const ENVELOPE_KINDS = [
  "triage",
  "refine",
  "implement",
  "ci",
  "review",
  "verify",
  "merge",
  "human_gate",
] as const;

export type EnvelopeKind = (typeof ENVELOPE_KINDS)[number];

// Deprecated and NOT injected into any prompt. It is kept exported because
// `tests/engine/envelope.test.ts` pins the deprecation, and because it
// records the ADR-0012 history. The current path is ADR-0030's: the role
// calls the bridge's `submit_envelope` tool and the envelope is validated
// against the role's schema at the call boundary. Do not follow the advice
// in the string.
export const ENVELOPE_INSTRUCTION =
  "[DEPRECATED — parse phase] When done, emit your final envelope as typed JSON. " +
  "Use Output.object({ schema: DispatchEnvelopeSchema }) instead of <agent_result> tags.";

export const ARTIFACT_TYPES = [
  "specification",
  "acceptance-criteria",
  "diff",
  "commit",
  "test-report",
  "build-log",
  "review",
  "approval",
  "verification",
  "merge-record",
  // Free-form explanatory note attached to a decision (e.g. a blocker reason).
  // Distinct from structured artifact kinds above.
  "note",
] as const;

export const AGENT_RESULT_STATUSES = [
  "succeeded",
  "needs_info",
  "blocked",
  "failed",
  "human_decision_required",
] as const;

export type AgentResultStatus = (typeof AGENT_RESULT_STATUSES)[number];

export const ArtifactRefSchema = z.object({
  artifact_id: z.string().min(1),
});

// Canonical output artifact: a worker claims a sidecar file by `uri` +
// `content_sha256`.
const CanonicalOutputArtifactSchema = z.object({
  artifact_id: z.string().min(1),
  type: z.enum(ARTIFACT_TYPES),
  uri: z.string().min(1),
  content_sha256: z.string().min(1),
  created_at: z.string().min(1),
});

// A specification artifact whose file the WORKER wrote.
//
// The refine role's tool surface has no shell and no hash tool, so it
// cannot compute a sha256 — the prompt's example asked for one anyway,
// and the role's honest answer was to omit the artifact, which the T06
// guard refused with "transition T06 requires an output artifact of type
// [specification] but none was produced" (qa corridor, 2026-10-22).
//
// So a specification row may name the file it wrote and leave the hash
// to the engine, which hashes the file on disk
// (`hydrateSpecArtifacts`). The other artifact types keep the canonical
// shape: their workers CAN produce a hash, so requiring one catches a
// worker that did not do the work.
const SpecificationOutputArtifactSchema = z.object({
  artifact_id: z.string().min(1),
  type: z.literal("specification"),
  uri: z.string().min(1),
  content_sha256: z.string().min(1).optional(),
  created_at: z.string().min(1).optional(),
});

// Commit / merge records carry no content hash — the git sha IS the
// artifact_id, and the `uri` is a ref file (e.g. refs/heads/main). Shipped
// verbatim by workers on the T11 and merge paths.
//
// LLMs reason "sha is the id" and frequently emit `{type:"commit", sha}`
// without a separate `artifact_id` (run17 ticket 01 implement). The
// preprocess fills `artifact_id = "commit-<sha>"` (or `"merge-<sha>"` for
// merge-records) when missing, so downstream `allEvidenceResolved`
// (ticket 21) and the audit log can join artifact_id back to the SHA.
// Explicit `artifact_id` is preserved unchanged.
//
// Ticket 27 extends the lenient-spelling pattern: workers also use
// `url` as a synonym for `uri`, and emit `diff` / `commit_message` as
// commit-adjacent record types (no content_sha256/created_at needed).
// Both are accepted via the same preprocess.
const RecordArtifactSchema = z.preprocess(
  (input) => {
    if (typeof input !== "object" || input === null) return input;
    const obj = { ...(input as Record<string, unknown>) };
    // url → uri alias.
    if (typeof obj.uri !== "string" && typeof obj.url === "string") {
      obj.uri = obj.url;
      delete obj.url;
    }
    if (typeof obj.artifact_id === "string" && obj.artifact_id.length > 0) {
      return obj;
    }
    if (typeof obj.sha === "string" && obj.sha.length > 0) {
      const t = obj.type;
      const prefix =
        t === "merge-record" ? "merge" :
        t === "diff" ? "diff" :
        t === "commit_message" ? "commit_message" :
        "commit";
      obj.artifact_id = `${prefix}-${obj.sha}`;
    }
    return obj;
  },
  z.object({
    artifact_id: z.string().min(1),
    type: z.enum(["commit", "merge-record", "diff", "commit_message"]),
    uri: z.string().optional(),
    url: z.string().optional(),
    description: z.string().optional(),
    content_sha256: z.string().optional(),
    created_at: z.string().optional(),
    sha: z.string().optional(),
  }),
);

// Inline output artifact: a worker that could not (or did not) write the file
// ships the content in the envelope. The engine's refine dispatch materializes
// it to disk and canonicalizes the artifact before the transition decision
// (ticket 17); every other consumer treats the two shapes interchangeably.
const InlineOutputArtifactSchema = z.object({
  artifact_id: z.string().min(1),
  type: z.enum(ARTIFACT_TYPES),
  content: z.string().min(1),
  uri: z.string().optional(),
  content_sha256: z.string().optional(),
  created_at: z.string().optional(),
});

export const OutputArtifactSchema = z.union([
  InlineOutputArtifactSchema,
  RecordArtifactSchema,
  SpecificationOutputArtifactSchema,
  CanonicalOutputArtifactSchema,
]);

export type ArtifactType = (typeof ARTIFACT_TYPES)[number];
export type ArtifactRef = z.infer<typeof ArtifactRefSchema>;
export type OutputArtifact = z.infer<typeof OutputArtifactSchema>;

export const EnvelopeFrameSchema = z.object({
  operation_id: z.string().min(1),
  ticket_id: z.string().min(1),
  agent: z.string().min(1),
  status: z.enum(AGENT_RESULT_STATUSES),
  proposed_state: z.string().nullable(),
  current_state_observed: z.string().min(1),
  reason: z.string().min(1),
  output_artifacts: z.array(OutputArtifactSchema),
  evidence_refs: z.array(ArtifactRefSchema),
  warnings: z.array(z.string()),
  errors: z.array(z.string()),
  created_at: z.string().min(1),
  // Optional feedback block (closes ADR-0023 G5; mirrors the upstream
  // `factory-ci-gate.md` `## Feedback` block). All fields optional,
  // all single-line strings. Populated by the verify role when it observes
  // friction, ambiguity, or useful suggestions during verification; absent
  // when the run was uneventful. The orchestrator persists populated blocks
  // to `.artifacts/feedback/<feature>/<ticket>-<timestamp>.json` for audit.
  feedback: z
    .object({
      instruction_clarity: z.string().min(1).optional(),
      ambiguity: z.string().min(1).optional(),
      workflow_friction: z.string().min(1).optional(),
      tooling_friction: z.string().min(1).optional(),
      what_went_well: z.string().min(1).optional(),
      proposal: z.string().min(1).optional(),
    })
    .optional(),
});

const TriageClassificationSchema = z.object({
  work_type: z.enum([
    "feature",
    "bug",
    "refactor",
    "chore",
    "docs",
    "test",
  ]),
  urgency: z.enum(["low", "medium", "high", "critical"]),
  impact: z.enum(["low", "medium", "high"]),
  dependencies: z.array(z.string()),
  risks: z.array(z.string()),
});

const TriageDuplicateAnalysisSchema = z.object({
  is_duplicate: z.union([z.literal(true), z.literal(false), z.literal("uncertain")]),
  candidate_ticket_ids: z.array(z.string()),
  similarity_reason: z.string().min(1),
  recommended_action: z.enum([
    "link",
    "close_as_duplicate",
    "continue_investigation",
  ]),
});

export const TriageAnalysisSchema = z.object({
  classification: TriageClassificationSchema,
  duplicate_analysis: TriageDuplicateAnalysisSchema,
  // Verbatim text from the ticket body (min 16 chars). The Orchestrator
  // validates this is a real substring of the ticket body before accepting
  // T01/T02/T03 — a hallucinated quote never matches, so the discipline
  // prevents the run16 ticket 03/04 style hallucination where the Triage
  // Sub-agent invented content that does not exist in the ticket body.
  body_quote: z.string().min(16),
});

export const RefineAnalysisSchema = z.object({
  spec_path: z.string().min(1),
  spec_version: z.string().min(1),
  acceptance_criteria_version: z.string().min(1),
  elements: z.array(z.enum(SPEC_ELEMENTS)),
  // Self-assessment block (ADR-0025, ticket 02). Optional for backward
  // compatibility with refine envelopes emitted before the field was added.
  // T08 reads the typed `RefineSelfAssessment` to gate `auto_approve_spec`.
  self_assessment: z
    .object({
      scope: z.enum(["in_scope", "out_of_scope", "scope_change_required"]),
      ac_coverage: z.enum(["complete", "partial", "missing"]),
      adr_refs: z.array(z.string()),
      glossary_terms: z.array(z.string()),
      risks: z.array(z.string()),
      risk_count: z.number().int().nonnegative(),
    })
    .optional(),
});

export const RefineApprovalSchema = z.object({
  decision: z.enum(REFINEMENT_DECISIONS),
  spec_version: z.string().min(1),
  acceptance_criteria_version: z.string().min(1),
  rationale: z.string().min(1),
});

export const HumanGateApprovalSchema = z.object({
  decision: z.enum(HUMAN_GATE_DECISIONS),
  spec_version: z.string(),
  acceptance_criteria_version: z.string(),
  rationale: z.string().min(1),
});

const gitShaSchema = z.string().refine(isGitSha, "must be a git commit SHA (7-40 hex characters)");

export const ImplementAnalysisSchema = z
  .object({
    commit_sha: z.string().nullable().refine(
      (v) => v === null || isGitSha(v),
      "must be null or a git commit SHA (7-40 hex characters)",
    ),
    spec_version: z.string().min(1),
    acceptance_criteria_version: z.string().min(1),
    files_changed: z.array(z.string()),
    tests_added: z.array(z.string()),
    known_limitations: z.array(z.string()),
    scope_change: z.boolean(),
    scope_change_reason: z.string().nullable(),
    // Why the dispatch ended without a commit, when the reason is NOT a
    // divergence from the approved scope — the tool-loop budget ran out, a
    // tool could not run here. Three states, one field each: a landed
    // commit, a scope divergence, an incomplete dispatch. Filing a budget
    // exhaustion as a scope change put an engine problem in front of a
    // human as if the approved scope were wrong.
    //
    // Defaulted, so a model that omits the field on a committed or
    // scope-change envelope parses cleanly. The refine below still rejects
    // every other combination.
    incomplete_reason: z.string().nullable().default(null),
  })
  .refine(
    (v) => {
      // 1. Committed: the work landed, there is no divergence, and nothing
      //    is outstanding.
      if (
        v.scope_change === false &&
        v.commit_sha !== null &&
        v.scope_change_reason === null &&
        v.incomplete_reason === null
      ) {
        return true;
      }
      // 2. Scope divergence: the implementer stopped rather than guess
      //    outside the approved scope.
      if (
        v.scope_change === true &&
        v.commit_sha === null &&
        typeof v.scope_change_reason === "string" &&
        v.scope_change_reason.trim().length > 0 &&
        v.incomplete_reason === null
      ) {
        return true;
      }
      // 3. Incomplete: the dispatch could not finish, and the reason is not
      //    a divergence.
      if (
        v.scope_change === false &&
        v.commit_sha === null &&
        v.scope_change_reason === null &&
        typeof v.incomplete_reason === "string" &&
        v.incomplete_reason.trim().length > 0
      ) {
        return true;
      }
      return false;
    },
    {
      message:
        "implement_analysis must be mutually consistent: it is in exactly one of three states — " +
        "commit (scope_change=false) requires a non-null git-SHA commit_sha, a null scope_change_reason, and a null incomplete_reason; " +
        "scope-change stop (scope_change=true) requires a null commit_sha, a non-empty scope_change_reason, and a null incomplete_reason; " +
        "incomplete stop (scope_change=false) requires a null commit_sha, a null scope_change_reason, and a non-empty incomplete_reason",
    },
  );

export const ReviewFindingSchema = z.object({
  finding_id: z.string().min(1),
  dimension: z.enum([
    "correctness",
    "scope compliance",
    "maintainability",
    "design quality",
    "security",
    "data safety",
    "performance",
    "test quality",
    "migration safety",
    "documentation",
    "adr compliance",
    "observability and operability",
  ]),
  severity: z.enum(["blocking", "non_blocking", "informational"]),
  file: z.string().min(1),
  location: z.string().min(1),
  description: z.string().min(1),
  impact: z.string().min(1),
  recommendation: z.string().min(1),
});

export const ReviewAnalysisSchema = z.object({
  result: z.enum(["approved", "changes_requested", "human_decision_required"]),
  reviewed_commit_sha: gitShaSchema,
  findings: z.array(ReviewFindingSchema),
  reason: z.string().min(1),
});

export const AcceptanceCriterionResultSchema = z.object({
  criterion_id: z.string().min(1),
  status: z.enum(["passed", "failed", "not_run", "blocked"]),
  evidence_refs: z.array(ArtifactRefSchema),
  notes: z.string().min(1),
});

export const VerificationEnvironmentSchema = z.object({
  operating_system: z.string().min(1),
  runtime_versions: z.record(z.string(), z.string()),
  dependency_lock_hash: z.string().nullable(),
});

export const VerificationAnalysisSchema = z.object({
  commit_sha: gitShaSchema,
  acceptance_criteria_results: z.array(AcceptanceCriterionResultSchema),
  commands_run: z.array(z.string().min(1)),
  environment: VerificationEnvironmentSchema,
  result: z.enum(["passed", "failed", "blocked"]),
});

export const MergeGuardCheckSchema = z.object({
  guard: z.enum([
    "target_branch_correct",
    "approved_commit_current",
    "human_merge_approval_valid",
    "review_approval_valid",
    "verification_evidence_valid",
    "no_unresolved_blocking_findings",
    "merge_strategy_authorized",
    "branch_protection_satisfied",
  ]),
  status: z.enum(["passed", "failed"]),
  notes: z.string().min(1),
});

export const MergeRecordSchema = z.object({
  ticket_id: z.string().min(1),
  source_branch: z.string().min(1),
  target_branch: z.string().min(1),
  approved_commit_sha: gitShaSchema,
  merge_commit_sha: gitShaSchema,
  merge_strategy: z.enum(["merge", "squash", "rebase"]),
  merged_at: z.string().min(1),
  verification_artifact_id: z.string().min(1),
  review_artifact_id: z.string().min(1),
  human_approval_id: z.string().min(1),
});

export const MergeAnalysisSchema = z.object({
  result: z.enum(["merged", "human_decision_required"]),
  source_branch: z.string().min(1),
  target_branch: z.string().min(1),
  approved_commit_sha: gitShaSchema,
  merge_strategy: z.enum(["merge", "squash", "rebase"]),
  guard_checks: z.array(MergeGuardCheckSchema),
  conflict_detected: z.boolean(),
  merge_record: MergeRecordSchema.nullable(),
  reason: z.string().min(1),
});

export const CiStepResultSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
  kind: z.enum(CI_FAILURE_CLASSIFICATIONS),
  ok: z.boolean(),
  exit_code: z.number().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  duration_ms: z.number(),
});

export const CiAnalysisSchema = z
  .object({
    result: z.enum(["passed", "failed"]),
    failure_classification: z.enum(CI_FAILURE_CLASSIFICATIONS).nullable(),
    reason: z.string().min(1),
    steps: z.array(CiStepResultSchema),
  })
  .refine(
    (v) => {
      if (v.result === "passed") return v.failure_classification === null;
      return v.failure_classification !== null;
    },
    {
      message:
        "ci_analysis must be mutually consistent: " +
        "a passed run never names a classification; a failed run always does",
    },
  );

export const TriageEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("triage"),
  triage_analysis: TriageAnalysisSchema,
});

export const RefineEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("refine"),
  refine_analysis: RefineAnalysisSchema,
});

export const ImplementEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("implement"),
  implement_analysis: ImplementAnalysisSchema,
});

export const ReviewEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("review"),
  review_analysis: ReviewAnalysisSchema,
});

export const VerifyEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("verify"),
  verification_analysis: VerificationAnalysisSchema,
});

export const MergeEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("merge"),
  merge_analysis: MergeAnalysisSchema,
});

export const CiEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("ci"),
  ci_analysis: CiAnalysisSchema,
});

export const HumanGateEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("human_gate"),
  refine_approval: HumanGateApprovalSchema,
});

export const DispatchEnvelopeSchema = z.discriminatedUnion("kind", [
  TriageEnvelopeSchema,
  RefineEnvelopeSchema,
  ImplementEnvelopeSchema,
  CiEnvelopeSchema,
  ReviewEnvelopeSchema,
  VerifyEnvelopeSchema,
  MergeEnvelopeSchema,
  HumanGateEnvelopeSchema,
]);

// Flat per-role arm registry. The two-phase tool loop (ADR-0026) hands the
// model a single flat object schema for the role it is serving; the union
// above stays the authoritative source for downstream consumers
// (cassette, dispatch, refine/implement github-path). The union is composed
// from the same arms exported here — no schema duplication.
//
// `as const` preserves each arm's ZodObject identity so
// `z.infer<typeof RoleEnvelopeSchema["triage"]>` resolves to
// `TriageEnvelope`. `satisfies` enforces that every `EnvelopeKind` has an
// arm and that every value is a ZodType, without widening the property
// types.
export const RoleEnvelopeSchema = {
  triage: TriageEnvelopeSchema,
  refine: RefineEnvelopeSchema,
  implement: ImplementEnvelopeSchema,
  ci: CiEnvelopeSchema,
  review: ReviewEnvelopeSchema,
  verify: VerifyEnvelopeSchema,
  merge: MergeEnvelopeSchema,
  human_gate: HumanGateEnvelopeSchema,
} as const satisfies Record<EnvelopeKind, ZodType>;

export type DispatchEnvelope = z.infer<typeof DispatchEnvelopeSchema>;
export type TriageEnvelope = z.infer<typeof TriageEnvelopeSchema>;
export type RefineEnvelope = z.infer<typeof RefineEnvelopeSchema>;
export type ImplementEnvelope = z.infer<typeof ImplementEnvelopeSchema>;
export type CiEnvelope = z.infer<typeof CiEnvelopeSchema>;
export type ReviewEnvelope = z.infer<typeof ReviewEnvelopeSchema>;
export type VerifyEnvelope = z.infer<typeof VerifyEnvelopeSchema>;
export type MergeEnvelope = z.infer<typeof MergeEnvelopeSchema>;
export type HumanGateEnvelope = z.infer<typeof HumanGateEnvelopeSchema>;

export type Envelope =
  | TriageEnvelope
  | RefineEnvelope
  | ImplementEnvelope
  | CiEnvelope
  | ReviewEnvelope
  | VerifyEnvelope
  | MergeEnvelope
  | HumanGateEnvelope;

export type TriageAnalysis = z.infer<typeof TriageAnalysisSchema>;
export type RefineAnalysis = z.infer<typeof RefineAnalysisSchema>;
export type HumanGateApproval = z.infer<typeof HumanGateApprovalSchema>;
export type ImplementAnalysis = z.infer<typeof ImplementAnalysisSchema>;
export type ReviewAnalysis = z.infer<typeof ReviewAnalysisSchema>;
export type VerificationAnalysis = z.infer<typeof VerificationAnalysisSchema>;
export type MergeAnalysis = z.infer<typeof MergeAnalysisSchema>;
export type CiAnalysis = z.infer<typeof CiAnalysisSchema>;

export type EnvelopeFrame = z.infer<typeof EnvelopeFrameSchema>;

// Optional feedback block (ADR-0025 G5; ticket ci-audit-trail/02).
// All fields optional; absent fields are omitted, never empty strings.
export const FeedbackBlockSchema = z.object({
  instruction_clarity: z.string().min(1).optional(),
  ambiguity: z.string().min(1).optional(),
  workflow_friction: z.string().min(1).optional(),
  tooling_friction: z.string().min(1).optional(),
  what_went_well: z.string().min(1).optional(),
  proposal: z.string().min(1).optional(),
});

export type FeedbackBlock = z.infer<typeof FeedbackBlockSchema>;

// Narrow schema the CI `explain` node (lib/engine/langgraph/subgraphs/ci.ts)
// asks the model to emit. The LLM may override the deterministic
// `reason` and optionally populate the `feedback` block. It cannot
// mutate `result`, `failure_classification`, or `steps`; those fields
// stay authoritative on the deterministic envelope (ticket ci-audit-trail/02
// AC5 invariant).
export const ExplainOverrideSchema = z.object({
  reason: z.string().min(1),
  feedback: FeedbackBlockSchema.optional(),
});

export type ExplainOverride = z.infer<typeof ExplainOverrideSchema>;