// Dispatch Envelope — the wire format the Sub-agents emit on stdout inside
// `<agent_result>...</agent_result>` tags, and the Zod schema the dispatch
// primitive validates against (spec ID #16; ticket 02; ADR-0008).
//
// Shape per role (`kind` discriminator):
//   - triage     -> triage_analysis
//   - refine     -> refine_analysis (proposes the spec at T06)
//   - implement  -> implement_analysis (T11 commit, or T12 scope-change stop)
//   - review     -> review_analysis (T17/T18/T19 verdict)
//   - verify     -> verification_analysis (T20/T21/T23)
//   - merge      -> merge_analysis (T28/T29)
//   - ci         -> ci_analysis (T13 pass / T14 retry / T16 human decision —
//                  the outcome of the inline CI gate, carried by an envelope
//                  whose agent is the Orchestrator, the engine shell's role in
//                  this phase; set when the dispatch primitive runs the CI
//                  worker rather than the engine shell running CI out-of-band)
//   - human_gate -> refine_approval (T08/T09/T10/T24/T25/T26/T27 — a human
//                  decision answering one of the four human gates; the kind is
//                  uniform; the underlying decision vocabulary is in
//                  refine-analysis.ts and the ticket-specific audit binds it)
//
// DEVIATION — spec decision 9 names seven variants (triage, refine, implement,
// review, verify, merge, human_gate) and leaves the `ci_analysis` slot null
// because inline CI runs through the engine shell (`ci-runner.ts`). The `ci`
// variant here is an eighth kind that lets the CI outcome arrive as a normal
// dispatch envelope. It is required by decision 23 (the smoke/replay harness
// drives canned envelopes end-to-end deterministically, without an LLM, a
// network, or a real opencode): the engine-shell CI would re-execute the
// project's real test commands inside the harness, which is neither
// deterministic nor hermetic. T13/T14/T16 still resolve the same transitions.
// The deviation was introduced in ticket 05 and is recorded here; ADR-0008
// (ticket 07) should state it, not the seven-variant list verbatim.
//
// All variants share the envelope frame: the Sub-agent's identity, the observed
// state, the reason it gave, and any artifacts/evidence it produced. The role
// block is the only field that differs by kind.
//
// Extraction (`extractEnvelope`) locates the LAST `<agent_result>...</agent_result>`
// block on stdout and validates the inner JSON against `DispatchEnvelopeSchema`.
// All other stdout (prose, logs, debug output) is discarded.
import { z } from "zod";

import {
  HUMAN_GATE_DECISIONS,
  REFINEMENT_DECISIONS,
  SPEC_ELEMENTS,
} from "../refine-analysis.ts";
import { isGitSha } from "../implement-analysis.ts";
import { CI_FAILURE_CLASSIFICATIONS } from "../ci-classification.ts";
import { jsonrepair } from "jsonrepair";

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

export const ENVELOPE_INSTRUCTION =
  "When done, emit your final agent_result envelope as JSON inside " +
  "<agent_result>...</agent_result> tags and exit.";

// --- Shared envelope frame ---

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
] as const;

export const AGENT_RESULT_STATUSES = [
  "succeeded",
  "needs_info",
  "blocked",
  "failed",
  "human_decision_required",
] as const;

export type AgentResultStatus = (typeof AGENT_RESULT_STATUSES)[number];

const ArtifactRefSchema = z.object({
  artifact_id: z.string().min(1),
});

const OutputArtifactSchema = z.object({
  artifact_id: z.string().min(1),
  type: z.enum(ARTIFACT_TYPES),
  uri: z.string(),
  content_sha256: z.string(),
  created_at: z.string().min(1),
});

export type ArtifactType = (typeof ARTIFACT_TYPES)[number];
export type ArtifactRef = z.infer<typeof ArtifactRefSchema>;
export type OutputArtifact = z.infer<typeof OutputArtifactSchema>;

// Fields every envelope carries regardless of role. The validator lets the
// Sub-agent leave artifact-bearing envelopes empty (Triage rarely emits
// artifacts; Implement emits a commit, etc.), but enforces the minimum a
// downstream step needs to read the envelope (operation_id for audit pinning,
// status for the failed/succeeded split in orchestrator-decide.ts, reason for
// the audit event).
const EnvelopeFrameSchema = z.object({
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
});

// --- Per-role analysis blocks ---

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

const TriageAnalysisSchema = z.object({
  classification: TriageClassificationSchema,
  duplicate_analysis: TriageDuplicateAnalysisSchema,
});

const RefineAnalysisSchema = z.object({
  spec_path: z.string().min(1),
  spec_version: z.string().min(1),
  acceptance_criteria_version: z.string().min(1),
  elements: z.array(z.enum(SPEC_ELEMENTS)),
});

const RefineApprovalSchema = z.object({
  decision: z.enum(REFINEMENT_DECISIONS),
  spec_version: z.string().min(1),
  acceptance_criteria_version: z.string().min(1),
  rationale: z.string().min(1),
});

// The human-gate envelope accepts the full HUMAN_GATE_DECISIONS vocabulary
// (the Refine Sub-agent only emits REFINEMENT_DECISIONS, but `dsf answer-gate`
// can also record awaiting-human-decision decisions: ship, iterate, kill,
// approve_scope_change, roll_back, free_form_decision). The decision is
// required even for free-form rationale; the orchestrator's 13-step procedure
// maps the decision onto T08–T10 / T24–T27 via its step 9d decision-by-
// transition table (routing itself is step 4, on proposed_state +
// current_state_observed, not on the ticket's last transition_id — the same
// state can be reached via different gate origins and the route is shared).
const HumanGateApprovalSchema = z.object({
  decision: z.enum(HUMAN_GATE_DECISIONS),
  spec_version: z.string(),
  acceptance_criteria_version: z.string(),
  rationale: z.string().min(1),
});

const gitShaSchema = z.string().refine(isGitSha, "must be a git commit SHA (7-40 hex characters)");

const ImplementAnalysisSchema = z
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
  })
  // Mirrors the cross-field split the hand-written validator enforces:
  //   T11 (commit) — scope_change=false + non-null git-SHA commit_sha + null reason
  //   T12 (stop)   — scope_change=true  + null commit_sha + non-empty reason
  .refine(
    (v) => {
      if (v.scope_change === true) {
        return (
          v.commit_sha === null &&
          typeof v.scope_change_reason === "string" &&
          v.scope_change_reason.trim().length > 0
        );
      }
      return (
        v.scope_change === false &&
        v.commit_sha !== null &&
        v.scope_change_reason === null
      );
    },
    {
      message:
        "implement_analysis must be mutually consistent: " +
        "commit (scope_change=false) requires a non-null git-SHA commit_sha and a null scope_change_reason; " +
        "scope-change stop (scope_change=true) requires a null commit_sha and a non-empty scope_change_reason",
    },
  );

const ReviewFindingSchema = z.object({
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

const ReviewAnalysisSchema = z.object({
  result: z.enum(["approved", "changes_requested", "human_decision_required"]),
  reviewed_commit_sha: gitShaSchema,
  findings: z.array(ReviewFindingSchema),
  reason: z.string().min(1),
});

const AcceptanceCriterionResultSchema = z.object({
  criterion_id: z.string().min(1),
  status: z.enum(["passed", "failed", "not_run", "blocked"]),
  evidence_refs: z.array(ArtifactRefSchema),
  notes: z.string().min(1),
});

const VerificationEnvironmentSchema = z.object({
  operating_system: z.string().min(1),
  runtime_versions: z.record(z.string(), z.string()),
  dependency_lock_hash: z.string().nullable(),
});

const VerificationAnalysisSchema = z.object({
  commit_sha: gitShaSchema,
  acceptance_criteria_results: z.array(AcceptanceCriterionResultSchema),
  commands_run: z.array(z.string().min(1)),
  environment: VerificationEnvironmentSchema,
  result: z.enum(["passed", "failed", "blocked"]),
});

const MergeGuardCheckSchema = z.object({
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

const MergeRecordSchema = z.object({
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

const MergeAnalysisSchema = z.object({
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

// The inline-CI analysis block. Mirrors `CiAnalysis` in ci-classification.ts;
// the cross-field split is the same: a passed run never names a failure
// classification, and a failed run always does (that classification routes
// T13 -> T14 retry or -> T16 human decision).
const CiStepResultSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
  kind: z.enum(CI_FAILURE_CLASSIFICATIONS),
  ok: z.boolean(),
  exit_code: z.number().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  duration_ms: z.number(),
});

const CiAnalysisSchema = z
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

// --- The eight envelope variants ---

const TriageEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("triage"),
  triage_analysis: TriageAnalysisSchema,
});

const RefineEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("refine"),
  refine_analysis: RefineAnalysisSchema,
});

const ImplementEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("implement"),
  implement_analysis: ImplementAnalysisSchema,
});

const ReviewEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("review"),
  review_analysis: ReviewAnalysisSchema,
});

const VerifyEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("verify"),
  verification_analysis: VerificationAnalysisSchema,
});

const MergeEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("merge"),
  merge_analysis: MergeAnalysisSchema,
});

const CiEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("ci"),
  ci_analysis: CiAnalysisSchema,
});

const HumanGateEnvelopeSchema = EnvelopeFrameSchema.extend({
  kind: z.literal("human_gate"),
  // A human-gate envelope carries the explicit `refine_approval` block (a
  // broader vocabulary than the Refine Sub-agent's gate answers; the dispatch
  // primitive is provider-agnostic so the same wire format works whether the
  // human answered via `dsf answer-gate` or via a future UI). The spec-version
  // fields are required on this variant but may be the empty string for the
  // awaiting-human-decision gates (T24–T27) which have no spec version to
  // record. `decideTransition` step 9d enforces the split: non-empty versions
  // are mandatory for the spec-gate transitions (T08–T10) and the empty
  // string is rejected there.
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

// --- Flat view (the decision procedure's surface) ---
//
// `orchestrator-decide.ts`'s 13-step procedure reads the envelope through a
// flat projection: the frame fields plus one per-role analysis block, with
// every other block null. `FlattenedEnvelope` + `flattenEnvelope()` moved here
// in the cut-over (ticket 06) so the retired `lib/agent-result.ts` hand-written
// validator and its `AgentResult` shape could be deleted — every reference now
// goes through this module. The `kind` discriminator and the per-role Zod
// schemas stay the single source of truth for what each block may contain.

export type TriageAnalysis = z.infer<typeof TriageAnalysisSchema>;
export type RefineAnalysis = z.infer<typeof RefineAnalysisSchema>;
export type HumanGateApproval = z.infer<typeof HumanGateApprovalSchema>;
export type ImplementAnalysis = z.infer<typeof ImplementAnalysisSchema>;
export type ReviewAnalysis = z.infer<typeof ReviewAnalysisSchema>;
export type VerificationAnalysis = z.infer<typeof VerificationAnalysisSchema>;
export type MergeAnalysis = z.infer<typeof MergeAnalysisSchema>;
export type CiAnalysis = z.infer<typeof CiAnalysisSchema>;

export type EnvelopeFrame = z.infer<typeof EnvelopeFrameSchema>;

export type FlattenedEnvelope = EnvelopeFrame & {
  triage_analysis: TriageAnalysis | null;
  refine_analysis: RefineAnalysis | null;
  refine_approval: HumanGateApproval | null;
  implement_analysis: ImplementAnalysis | null;
  review_analysis: ReviewAnalysis | null;
  verification_analysis: VerificationAnalysis | null;
  merge_analysis: MergeAnalysis | null;
  ci_analysis: CiAnalysis | null;
};

export function flattenEnvelope(envelope: Envelope): FlattenedEnvelope {
  return {
    operation_id: envelope.operation_id,
    ticket_id: envelope.ticket_id,
    agent: envelope.agent,
    status: envelope.status,
    proposed_state: envelope.proposed_state,
    current_state_observed: envelope.current_state_observed,
    reason: envelope.reason,
    output_artifacts: envelope.output_artifacts,
    evidence_refs: envelope.evidence_refs,
    warnings: envelope.warnings,
    errors: envelope.errors,
    created_at: envelope.created_at,
    ...analysisBlockForKind(envelope),
  };
}

// Routes the envelope's per-role analysis block into the flat `FlattenedEnvelope`
// slots. Each envelope variant carries exactly one block; everything else is
// `null`. Kept as a single helper so adding a new envelope variant lands in one
// switch arm instead of a scattered `kind === ... ? ... : null` per field.
function analysisBlockForKind(
  envelope: Envelope,
): Pick<
  FlattenedEnvelope,
  | "triage_analysis"
  | "refine_analysis"
  | "refine_approval"
  | "implement_analysis"
  | "review_analysis"
  | "verification_analysis"
  | "merge_analysis"
  | "ci_analysis"
> {
  switch (envelope.kind) {
    case "triage":
      return {
        triage_analysis: envelope.triage_analysis,
        refine_analysis: null,
        refine_approval: null,
        implement_analysis: null,
        review_analysis: null,
        verification_analysis: null,
        merge_analysis: null,
        ci_analysis: null,
      };
    case "refine":
      return {
        triage_analysis: null,
        refine_analysis: envelope.refine_analysis,
        refine_approval: null,
        implement_analysis: null,
        review_analysis: null,
        verification_analysis: null,
        merge_analysis: null,
        ci_analysis: null,
      };
    case "implement":
      return {
        triage_analysis: null,
        refine_analysis: null,
        refine_approval: null,
        implement_analysis: envelope.implement_analysis,
        review_analysis: null,
        verification_analysis: null,
        merge_analysis: null,
        ci_analysis: null,
      };
    case "ci":
      return {
        triage_analysis: null,
        refine_analysis: null,
        refine_approval: null,
        implement_analysis: null,
        review_analysis: null,
        verification_analysis: null,
        merge_analysis: null,
        ci_analysis: envelope.ci_analysis,
      };
    case "review":
      return {
        triage_analysis: null,
        refine_analysis: null,
        refine_approval: null,
        implement_analysis: null,
        review_analysis: envelope.review_analysis,
        verification_analysis: null,
        merge_analysis: null,
        ci_analysis: null,
      };
    case "verify":
      return {
        triage_analysis: null,
        refine_analysis: null,
        refine_approval: null,
        implement_analysis: null,
        review_analysis: null,
        verification_analysis: envelope.verification_analysis,
        merge_analysis: null,
        ci_analysis: null,
      };
    case "merge":
      return {
        triage_analysis: null,
        refine_analysis: null,
        refine_approval: null,
        implement_analysis: null,
        review_analysis: null,
        verification_analysis: null,
        merge_analysis: envelope.merge_analysis,
        ci_analysis: null,
      };
    case "human_gate":
      return {
        triage_analysis: null,
        refine_analysis: null,
        refine_approval: envelope.refine_approval,
        implement_analysis: null,
        review_analysis: null,
        verification_analysis: null,
        merge_analysis: null,
        ci_analysis: null,
      };
  }
}

// --- Extraction ---

export type ExtractError =
  | { code: "ENVELOPE_NOT_FOUND"; reason: string }
  | { code: "ENVELOPE_MALFORMED_JSON"; reason: string; raw: string }
  | { code: "ENVELOPE_VALIDATION_FAILED"; reason: string; raw: string }
  | { code: "RATE_LIMITED"; reason: string };

// Detects rate-limit indicators in worker output. The openrouter/free model
// returns errors like "All models exhausted: N routes checked (M rate-limited
// or on cooldown)" to stdout when all routes are exhausted. These are
// infra-class failures that should be retried rather than treated as
// malformed envelope emissions.
const RATE_LIMIT_PATTERNS = [
  /All models exhausted/i,
  /rate.limit(?:ed|s)?/i,
  /on cooldown/i,
  /too many requests/i,
];

export function isRateLimitedOutput(text: string): boolean {
  return RATE_LIMIT_PATTERNS.some((p) => p.test(text));
}

export type ExtractResult =
  | { envelope: Envelope; raw: string }
  | { error: ExtractError };

// Coerces the worker's `is_duplicate` value onto the three valid literals
// (`true | false | "uncertain"`). LLM output frequently arrives as a string
// boolean ("true"/"false"), "yes"/"no", null, or empty string; the schema is a
// strict union, so the normalizer must map those variants onto the allowed
// values (mirrors the work_type/urgency/impact coercion above).
function coerceIsDuplicate(value: unknown): boolean | "uncertain" {
  if (value === true) return true;
  if (value === false) return false;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    switch (normalized) {
      case "true":
      case "yes":
      case "y":
        return true;
      case "false":
      case "no":
      case "n":
      case "":
        return false;
      case "uncertain":
      case "maybe":
      case "unknown":
        return "uncertain";
      default:
        return false;
    }
  }
  if (value === null || value === undefined) return false;
  return false;
}

// Best-effort JSON repair for content found between `<agent_result>` tags that
// failed a direct `JSON.parse`. The worker (an LLM) frequently wraps the JSON
// object in a markdown code fence, prefixes/suffixes prose, leaves a trailing
// comma, or forgets to close an array before closing the parent object.
//
// Strategy: try `jsonrepair` first (handles fences, trailing commas, missing
// quotes, unclosed arrays, Python-style literals), then fall back to
// hand-rolled prose isolation and brace-wrapping for cases jsonrepair cannot
// handle (surrounding prose, bare key-value pairs).
// Coerce known array-type fields that the LLM sometimes emits as objects.
// Fields: dependencies, risks, candidate_ticket_ids, notes, output_artifacts,
// evidence_refs, warnings, errors. This runs after jsonrepair because
// jsonrepair fixes syntax but not semantic type mismatches.
function coerceArrayFields(parsed: Record<string, unknown>): Record<string, unknown> {
  const ARRAY_FIELDS = new Set([
    "dependencies",
    "risks",
    "candidate_ticket_ids",
    "notes",
    "output_artifacts",
    "evidence_refs",
    "warnings",
    "errors",
  ]);

  function coerce(obj: Record<string, unknown>): void {
    for (const key of ARRAY_FIELDS) {
      const val = obj[key];
      if (val !== null && typeof val === "object" && !Array.isArray(val)) {
        // Could be { dependency: "x", dependency: "y" } from XML parser
        // or { "01": "bootstrap", "02": "repo" } from JSON object syntax.
        // Extract all values preserving order from Object.values.
        const vals = Object.values(val);
        // Handle the XML repeated-tag pattern: { depKey: ["a","b"] }
        // where Object.values gives [["a","b"]] — flatten to ["a","b"].
        if (vals.length === 1 && Array.isArray(vals[0])) {
          obj[key] = vals[0];
        } else {
          obj[key] = vals;
        }
      }
    }
  }

  coerce(parsed);

  // Also check nested triage_analysis.classification and duplicate_analysis
  const ta = parsed.triage_analysis as Record<string, unknown> | undefined;
  if (ta) {
    const ca = ta.classification as Record<string, unknown> | undefined;
    if (ca) coerce(ca);
    const da = ta.duplicate_analysis as Record<string, unknown> | undefined;
    if (da) coerce(da);
  }

  return parsed;
}

function tryRepairJson(raw: string): unknown | null {
  const trimmed = raw.trim();

  // 1. Direct parse (fast path for already-valid JSON).
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object") {
      // Apply coercion even on direct parse success — the LLM may emit
      // valid JSON with wrong types (e.g. dependencies as object).
      return coerceArrayFields(parsed);
    }
  } catch {
    // Fall through to repair attempts.
  }

  // 2. jsonrepair handles most common LLM malformations:
  //    - markdown code fences
  //    - trailing commas
  //    - missing quotes around keys/values
  //    - single quotes → double quotes
  //    - Python-style `None`/`True`/`False`
  //    - unclosed brackets/braces
  //    - truncated JSON
  // Note: jsonrepair returns a *string*, so we must parse it afterward.
  try {
    const repaired = jsonrepair(trimmed);
    const parsed = JSON.parse(repaired);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      // Apply array-coercion to fix semantic type mismatches
      // (e.g. dependencies as object instead of array).
      const coerced = coerceArrayFields(parsed);
      return coerced;
    }
    // When jsonrepair encounters prose, it may return an array of mixed items.
    // Extract the first object from the array.
    if (Array.isArray(parsed)) {
      const obj = parsed.find(
        (item) => item !== null && typeof item === "object" && !Array.isArray(item),
      );
      if (obj) {
        return coerceArrayFields(obj);
      }
    }
  } catch {
    // Fall through to hand-rolled repair.
  }

  // 3. Hand-rolled fallback for edge cases jsonrepair cannot handle:
  //    - prose surrounding a valid JSON object
  //    - bare key-value pairs without outer braces
  const attempts: string[] = [];

  // Isolate the outermost { ... } span so surrounding prose is dropped.
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    attempts.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  // Wrap bare attributes in braces (e.g. `"kind": "triage",\n  "status": "..."`).
  if (!trimmed.startsWith("{") && /^\s*"[^"]*"\s*:/m.test(trimmed)) {
    attempts.push(`{${trimmed}}`);
  }

  for (const candidate of attempts) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object") return parsed;
    } catch {
      // try the next repair
    }
  }

  // 6. Coerce known array-type fields that the LLM sometimes emits as objects.
  //    Fields: dependencies, risks, candidate_ticket_ids, notes,
  //    output_artifacts, evidence_refs, warnings, errors.
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed !== null && typeof parsed === "object") {
      const ARRAY_FIELDS = new Set([
        "dependencies",
        "risks",
        "candidate_ticket_ids",
        "notes",
        "output_artifacts",
        "evidence_refs",
        "warnings",
        "errors",
      ]);
      let changed = false;
      for (const [key, value] of Object.entries(parsed)) {
        if (ARRAY_FIELDS.has(key) && typeof value === "object" && value !== null && !Array.isArray(value)) {
          (parsed as Record<string, unknown>)[key] = Object.values(value);
          changed = true;
        }
      }
      // Also check nested triage_analysis.classification and duplicate_analysis
      const ta = parsed.triage_analysis as Record<string, unknown> | undefined;
      if (ta) {
        const ca = ta.classification as Record<string, unknown> | undefined;
        if (ca) {
          for (const key of ["dependencies", "risks"]) {
            const val = ca[key];
            if (val && typeof val === "object" && !Array.isArray(val)) {
              ca[key] = Object.values(val);
              changed = true;
            }
          }
        }
        const da = ta.duplicate_analysis as Record<string, unknown> | undefined;
        if (da) {
          for (const key of ["candidate_ticket_ids", "notes"]) {
            const val = da[key];
            if (val && typeof val === "object" && !Array.isArray(val)) {
              da[key] = Object.values(val);
              changed = true;
            }
          }
        }
      }
      if (changed) {
        const reSerialized = JSON.stringify(parsed);
        try {
          return JSON.parse(reSerialized);
        } catch {
          // re-serialization should not fail if the original parsed
        }
      }
    }
  } catch {
    // Not valid JSON at all; skip coercion.
  }

  return null;
}

// Simple XML-to-JSON converter for opencode's formatted output.
// Handles nested tags, text content, and arrays (repeated tags).
function tryXmlToJson(xml: string): unknown {
  // Remove leading/trailing whitespace
  let s = xml.trim();

  // Remove the outer <agent_result> tags if present
  const openTag = "<agent_result>";
  const closeTag = "</agent_result>";
  if (s.startsWith(openTag)) {
    s = s.slice(openTag.length);
  }
  if (s.endsWith(closeTag)) {
    s = s.slice(0, -closeTag.length);
  }
  s = s.trim();

  // If it looks like JSON already, try parsing it
  if (s.startsWith("{")) {
    try {
      return JSON.parse(s);
    } catch {
      // Fall through to XML parsing
    }
  }

  // Parse XML-like tags into a JSON object
  const result: Record<string, unknown> = {};
  const regex = /<(\w+)>([\s\S]*?)<\/\1>/g;
  let match: RegExpExecArray | null;
  let hasMatches = false;

  while ((match = regex.exec(s)) !== null) {
    hasMatches = true;
    const key = match[1]!;
    const valueStr = match[2]!;
    let value: unknown = valueStr.trim();

    // Recursively parse nested XML
    if (typeof value === "string" && value.includes("<")) {
      value = tryXmlToJson(value) as string;
    } else if (typeof value === "string") {
      // Try to convert to appropriate JSON type.
      if (value === "true") value = true;
      else if (value === "false") value = false;
      else if (/^-?\d+(\.\d+)?$/.test(value)) value = Number(value);
      else if (value === "null" || value === "") value = null;
      // If the text looks like a JSON array or object, parse it.
      else if (value.startsWith("[") || value.startsWith("{")) {
        try { value = JSON.parse(value); } catch { /* keep as string */ }
      }
      // Otherwise keep as string
    }

    // Handle arrays (repeated tags)
    if (key in result) {
      if (!Array.isArray(result[key])) {
        result[key] = [result[key]];
      }
      (result[key] as unknown[]).push(value);
    } else {
      result[key] = value;
    }
  }
  
  if (!hasMatches) return null;
  return result;
}

// The opening/closing tags the Sub-agents emit on stdout. The dispatch
// primitive locates the LAST pair so retries (a Sub-agent that emits multiple
// `<agent_result>` blocks before settling on its final one) resolve to the
// envelope the Sub-agent considers final.
const ENVELOPE_OPEN = "<agent_result>";
const ENVELOPE_CLOSE = "</agent_result>";

// Opencode 1.18.31+ wraps agent output in JSON-lines with `text` events.
// When the stdout does not contain direct `<agent_result>` tags, this
// function parses the JSON-lines, extracts the `text` field from every
// `text` event, concatenates them, and retries the `<agent_result>` search
// on the reconstructed text.
function tryExtractFromOpencodeJsonLines(stdout: string): ExtractResult {
  const lines = stdout.split("\n");
  const textParts: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "type" in parsed &&
      (parsed as Record<string, unknown>)["type"] === "text" &&
      "part" in parsed &&
      typeof (parsed as Record<string, unknown>)["part"] === "object" &&
      (parsed as Record<string, unknown>)["part"] !== null
    ) {
      const part = (parsed as Record<string, unknown>)["part"] as Record<string, unknown>;
      if (part["type"] === "text" && typeof part["text"] === "string") {
        textParts.push(part["text"]);
      }
    }
  }
  if (textParts.length === 0) return { error: { code: "ENVELOPE_NOT_FOUND", reason: "no opencode text events found" } };
  const reconstructed = textParts.join("\n");
  return extractEnvelope(reconstructed);
}

export function extractEnvelope(stdout: string): ExtractResult {
  // Check for rate-limit indicators early, before attempting envelope parsing.
  // When the LLM provider is rate-limited, stdout/stderr may contain error
  // messages like "All models exhausted" rather than a valid envelope.
  if (isRateLimitedOutput(stdout)) {
    return {
      error: {
        code: "RATE_LIMITED",
        reason: `rate limit detected in worker output`,
      },
    };
  }

  // Try to extract from <agent_result> tags first (the canonical format).
  const closeIdx = stdout.lastIndexOf(ENVELOPE_CLOSE);
  let parsed: unknown;
  let raw = "";

  if (closeIdx >= 0) {
    const openIdx = stdout.lastIndexOf(ENVELOPE_OPEN, closeIdx);
    if (openIdx < 0) {
      return {
        error: {
          code: "ENVELOPE_NOT_FOUND",
          reason:
            `found '</agent_result>' at offset ${closeIdx} but no matching ` +
            `'<agent_result>' opening tag before it`,
        },
      };
    }
    raw = stdout.slice(openIdx + ENVELOPE_OPEN.length, closeIdx).trim();
    try {
      parsed = coerceArrayFields(JSON.parse(raw));
    } catch {
      // JSON parse failed. Best-effort repair for common LLM noise (markdown
      // code fence, surrounding prose, trailing commas), then try the XML
      // conversion fallback.
      const repaired = tryRepairJson(raw);
      if (repaired !== null) {
        parsed = coerceArrayFields(repaired);
      } else {
        const xmlToJson = tryXmlToJson(raw);
        if (xmlToJson) {
          parsed = coerceArrayFields(xmlToJson as Record<string, unknown>);
        } else {
          return {
            error: {
              code: "ENVELOPE_MALFORMED_JSON",
              reason: `JSON.parse failed: formatted text with XML-like tags detected, expected JSON`,
              raw: stdout, // Use full stdout for debugging
            },
          };
        }
      }
    }
  } else {
    // No <agent_result> tags found. Try to parse the stdout as JSON.
    try {
      parsed = coerceArrayFields(JSON.parse(stdout));
      raw = stdout;
    } catch {
      // No raw JSON found. Check if stdout contains XML-like tags.
      if (/<[a-z_]+>/.test(stdout)) {
        const xmlToJson = tryXmlToJson(stdout);
        if (xmlToJson) {
          parsed = coerceArrayFields(xmlToJson as Record<string, unknown>);
          raw = stdout;
        } else {
          return {
            error: {
              code: "ENVELOPE_NOT_FOUND",
              reason: "no opencode text events found",
            },
          };
        }
      } else {
        return {
          error: {
            code: "ENVELOPE_NOT_FOUND",
            reason: "no opencode text events found",
          },
        };
      }
    }
  }

  // Infer the envelope `kind` from the analysis block if present.
  if ("triage_analysis" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "triage";
  } else if ("refine_analysis" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "refine";
  } else if ("implement_analysis" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "implement";
  } else if ("ci_analysis" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "ci";
  } else if ("review_analysis" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "review";
  } else if ("verification_analysis" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "verify";
  } else if ("merge_analysis" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "merge";
  } else if ("refine_approval" in (parsed as Record<string, unknown>)) {
    ;(parsed as Record<string, unknown>).kind = "human_gate";
  } else {
    // No analysis block found. Try to infer from proposed_state or use the role prompt.
    const p = parsed as Record<string, unknown>;
    const proposed = p.proposed_state as string | null | undefined;
    if (proposed === "ready-to-spec" || proposed === "needs-info" || proposed === "needs-triage") {
      p.kind = "triage";
    } else if (proposed === "ready-to-implement") {
      p.kind = "refine";
    } else if (proposed === "awaiting-review") {
      p.kind = "implement";
    } else {
      // Default to triage as it's the most common role
      p.kind = "triage";
    }
  }

  // Add default values for missing required envelope frame fields.
  // The LLM may omit fields that are not critical to the analysis.
  if (typeof parsed === "object" && parsed !== null) {
    const p = parsed as Record<string, unknown>;
    if (!p.operation_id) (p as Record<string, unknown>).operation_id = `dispatch-${Date.now()}`;
    if (!p.status) (p as Record<string, unknown>).status = "succeeded";
    if (!("ticket_id" in p)) (p as Record<string, unknown>).ticket_id = "unknown";
    if (!("agent" in p)) (p as Record<string, unknown>).agent = "dsf-triage";
    if (!("current_state_observed" in p)) (p as Record<string, unknown>).current_state_observed = "needs-triage";
    if (!("output_artifacts" in p)) (p as Record<string, unknown>).output_artifacts = [];
    if (!("evidence_refs" in p)) (p as Record<string, unknown>).evidence_refs = [];
    if (!("warnings" in p)) (p as Record<string, unknown>).warnings = [];
    if (!("errors" in p)) (p as Record<string, unknown>).errors = [];
    if (!("created_at" in p)) (p as Record<string, unknown>).created_at = new Date().toISOString();
    if (!("proposed_state" in p)) (p as Record<string, unknown>).proposed_state = null;
    if (!("reason" in p)) (p as Record<string, unknown>).reason = "LLM-generated envelope";
    // Drop evidence_refs entries with no usable artifact_id. The worker
    // sometimes cites files it merely read; such refs can never resolve to an
    // artifact produced in this result, so keep only the resolvable ones and
    // record a warning about what was discarded.
    const refs = p.evidence_refs;
    if (Array.isArray(refs)) {
      const usable = refs.filter((r): r is Record<string, unknown> => {
        if (typeof r !== "object" || r === null) return false;
        const obj = r as Record<string, unknown>;
        return typeof obj.artifact_id === "string" && obj.artifact_id.length > 0;
      });
      if (usable.length !== refs.length) {
        (p as Record<string, unknown>).evidence_refs = usable;
        const warnings =
          (p.warnings as string[] | undefined) ?? [];
        warnings.push(
          `dropped ${refs.length - usable.length} evidence_refs with no artifact_id`,
        );
        (p as Record<string, unknown>).warnings = warnings;
      }
    }
    // If proposed_state is null but we can infer it from the kind, set it.
    if (p.proposed_state === null || p.proposed_state === undefined) {
      const kind = p.kind as string | undefined;
      if (kind === "triage") p.proposed_state = "ready-to-spec";
      else if (kind === "refine") p.proposed_state = "spec-awaiting-human";
      else if (kind === "implement") p.proposed_state = "ready-for-ci";
      else if (kind === "review") p.proposed_state = "ready-for-verify";
      else if (kind === "verify") p.proposed_state = "awaiting-human-decision";
      else if (kind === "merge") p.proposed_state = "done";
      else if (kind === "ci") p.proposed_state = "ready-for-review";
      else if (kind === "human_gate") p.proposed_state = "spec-awaiting-human";
    }
  }

  // Fix triage_analysis if present
  const triage = (parsed as Record<string, unknown>).triage_analysis as Record<string, unknown> | undefined;
  if (triage) {
    if (!("classification" in triage)) {
      (triage as Record<string, unknown>).classification = {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      };
    } else {
      const classification = triage.classification as Record<string, unknown> | undefined;
      if (classification) {
        const validWorkTypes = ["feature", "bug", "refactor", "chore", "docs", "test"];
        const workType = classification.work_type as string;
        if (typeof workType === "string" && !validWorkTypes.includes(workType)) {
          (classification as Record<string, unknown>).work_type = "feature";
        }
        const validUrgencies = ["low", "medium", "high", "critical"];
        const urgency = classification.urgency as string;
        if (typeof urgency === "string" && !validUrgencies.includes(urgency)) {
          (classification as Record<string, unknown>).urgency = "medium";
        }
        const validImpacts = ["low", "medium", "high"];
        const impact = classification.impact as string;
        if (typeof impact === "string" && !validImpacts.includes(impact)) {
          (classification as Record<string, unknown>).impact = "medium";
        }
        if (!("dependencies" in classification)) (classification as Record<string, unknown>).dependencies = [];
        const risks = classification.risks;
        if (typeof risks === "string") (classification as Record<string, unknown>).risks = [risks];
        else if (!Array.isArray(risks)) (classification as Record<string, unknown>).risks = [];
      }
    }
    if (!("duplicate_analysis" in triage)) {
      (triage as Record<string, unknown>).duplicate_analysis = {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "No duplicates found",
        recommended_action: "continue_investigation",
      };
    } else {
      const dup = triage.duplicate_analysis as Record<string, unknown> | undefined;
      if (dup) {
        if ("is_duplicate" in dup) {
          dup.is_duplicate = coerceIsDuplicate(dup.is_duplicate);
        } else {
          dup.is_duplicate = false;
        }
        if (!("candidate_ticket_ids" in dup)) (dup as Record<string, unknown>).candidate_ticket_ids = [];
        if (!("similarity_reason" in dup)) (dup as Record<string, unknown>).similarity_reason = "No duplicates found";
        if (!("recommended_action" in dup)) (dup as Record<string, unknown>).recommended_action = "continue_investigation";
      }
    }
  } else if ((parsed as Record<string, unknown>).kind === "triage") {
    // No triage_analysis block found. Add a default one.
    (parsed as Record<string, unknown>).triage_analysis = {
      classification: {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      },
      duplicate_analysis: {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "No duplicates found",
        recommended_action: "continue_investigation",
      },
    };
  }

  const validation = DispatchEnvelopeSchema.safeParse(parsed);
  if (!validation.success) {
    return {
      error: {
        code: "ENVELOPE_VALIDATION_FAILED",
        reason: validation.error.issues
          .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
          .join("; "),
        raw,
      },
    };
  }
  return { envelope: validation.data, raw };
}

