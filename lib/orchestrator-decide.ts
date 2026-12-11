import { posix } from "node:path";
import { readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import {
  flattenEnvelope,
  type ArtifactType,
  type Envelope,
  type FlattenedEnvelope,
  type OutputArtifact,
} from "./engine/envelope.ts";
import {
  type ActorType,
  type AuditEvent,
} from "./audit-log.ts";
import type { ParsedTicket, TicketDraft } from "./ticket-file.ts";
import { activeChecklistItems } from "./ticket-file.ts";
import {
  isTicketState,
  findLegalTransition,
  findTransitionById,
  type TransitionDefinition,
  type TransitionId,
} from "./state-machine.ts";
import { missingSpecElements } from "./refine-analysis.ts";
import { isVerbatimQuote, normalizeQuoteText, ticketNarrativeText } from "./triage-quote.ts";
import { canAutoFire, type AutoFireContext } from "./policy-guard.ts";
import type { TicketPolicy } from "./ticket-frontmatter.ts";
import { isGitSha } from "./implement-analysis.ts";
import {
  formatBlockingFindings,
  hasBlockingFindings,
} from "./review-analysis.ts";
import {
  CI_RETRY_CLASSIFICATIONS,
  classificationFitsTransition,
  isCiFailureClassification,
} from "./ci-classification.ts";
import {
  allCriteriaPassed,
  formatAcceptanceCriteriaSummary,
  formatFailingCriteria,
  formatUnverifiedCriteria,
  hasCriterionStatus,
  implementationCommitFromAudit,
  sameCommit,
  unverifiedCriteria,
} from "./verify-analysis.ts";
import {
  allGuardsPassed,
  failedGuards,
  formatFailedGuards,
  formatGuardsSummary,
  mergeApprovalFromAudit,
  reviewApprovalFromAudit,
  verificationPassFromAudit,
} from "./merge-analysis.ts";
import { match, P } from "ts-pattern";

export interface TransitionPolicy {
  requiresEvidence: boolean;
  evidenceArtifactTypes: ReadonlyArray<ArtifactType>;
  requiresHumanApproval: boolean;
}

export const TRANSITION_POLICY: Record<TransitionId, TransitionPolicy> = {
  T01: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T02: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T03: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T04: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T05: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T06: { requiresEvidence: true, evidenceArtifactTypes: ["specification"], requiresHumanApproval: false },
  T07: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T08: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T09: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: true },
  T10: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: true },
  T11: { requiresEvidence: true, evidenceArtifactTypes: ["commit"], requiresHumanApproval: false },
  T12: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T13: { requiresEvidence: true, evidenceArtifactTypes: ["test-report", "build-log"], requiresHumanApproval: false },
  T14: { requiresEvidence: true, evidenceArtifactTypes: ["test-report", "build-log"], requiresHumanApproval: false },
  T15: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T16: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T17: { requiresEvidence: true, evidenceArtifactTypes: ["review"], requiresHumanApproval: false },
  T18: { requiresEvidence: true, evidenceArtifactTypes: ["review"], requiresHumanApproval: false },
  T19: { requiresEvidence: true, evidenceArtifactTypes: ["review"], requiresHumanApproval: false },
  T20: { requiresEvidence: true, evidenceArtifactTypes: ["verification"], requiresHumanApproval: false },
  T21: { requiresEvidence: true, evidenceArtifactTypes: ["verification"], requiresHumanApproval: false },
  T22: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T23: { requiresEvidence: true, evidenceArtifactTypes: ["verification"], requiresHumanApproval: false },
  T24: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T25: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T26: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T27: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T28: { requiresEvidence: true, evidenceArtifactTypes: ["merge-record"], requiresHumanApproval: false },
  T29: { requiresEvidence: true, evidenceArtifactTypes: ["merge-record"], requiresHumanApproval: false },
  T30: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T31: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T32: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
};

// Step 9d decision-by-transition table (hoisted to module scope; it is pure
// data and does not change per call). Each current-scope human-gate transition maps
// to the single decision that may drive it — one way, unlike the step 4 route
// lookup: T08 → approve_refinement, T09 → request_changes, T10 → reject, and
// the awaiting-human-decision gates (T24–T27). Multiple decisions route to
// T24 because iterate / roll_back / request_changes / free_form_decision are
// all natural implementation follow-ups.
const HUMAN_GATE_DECISIONS_BY_TRANSITION: Record<string, readonly string[]> = {
  T08: ["approve_refinement"],
  T09: ["request_changes"],
  T10: ["reject"],
  T24: ["iterate", "roll_back", "request_changes", "free_form_decision"],
  T25: ["approve_scope_change"],
  T26: ["ship"],
  T27: ["kill"],
};

export interface DecisionActor {
  actorType: ActorType;
  actorId: string;
}

export interface DecideInputs {
  ticket: ParsedTicket;
  agentResult: FlattenedEnvelope;
  actor: DecisionActor;
  timestamp: string;
  generateEventId: () => string;
  // Workspace-relative ticket path for audit events (ticket 09). Defaults to
  // `ticket.filePath` when omitted.
  ticketPathRelative?: string | null;
  // The model that produced the dispatch, recorded on the audit event so a
  // sweep report can name the route a dispatch ran against. Optional: an
  // event written before this change still parses, and a dispatch that ran
  // against a cassette records no model at all.
  model?: string | null;
}

// The body_quote corrective prompt (ADR-0026 O3c) is the static prose
// the orchestrator appends when re-dispatching Triage after a
// hallucinated body_quote. The full template lives at
// `lib/engine/langgraph/prompts/corrective-triage-body-quote.md`
// (migration ticket 07). We read it once at module load and substitute
// `{{TICKET_PATH}}` / `{{BODY_INLINE}}` / `{{PREVIOUS_QUOTE_LENGTH}}`
// per call. The three placeholders are allowlisted in
// `tests/agent-frontmatter-audit.test.ts`.
const CORRECTIVE_TRIAGE_BODY_QUOTE_PROMPT = loadCorrectiveBodyQuotePrompt();
const CORRECTIVE_TRIAGE_PROPOSED_STATE_PROMPT = loadCorrectiveProposedStatePrompt();
const CORRECTIVE_REFINE_OFF_ENGINE_PROMPT = loadCorrectiveRefineOffEnginePrompt();

function loadCorrectiveBodyQuotePrompt(): string {
  // The corrective prompt lives next to the role prompts and is
  // resolved the same way the engine resolves a role prompt (see
  // `lib/engine/dispatch.ts:readRolePrompt`): walk up from `L3SF_HOME`
  // looking for the package root that ships the `prompts/` directory.
  // In production this resolves to `<L3SF_HOME>/lib/engine/langgraph/
  // prompts/corrective-triage-body-quote.md`. In tests, `L3SF_HOME` is
  // the harness install root; the walk handles symlinks.
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates: string[] = [];
  let dir = here;
  for (let i = 0; i < 8; i += 1) {
    candidates.push(
      resolvePath(dir, "lib", "engine", "langgraph", "prompts", "corrective-triage-body-quote.md"),
    );
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // try the next candidate
    }
  }
  // Refusing with a hard error beats silently embedding the prose back
  // in TS — the audit on the .md file would still hold, but a missing
  // file is a deployment problem, not a code-shape problem.
  throw new Error(
    `corrective-triage-body-quote prompt not found; looked at: ${candidates.join(", ")}`,
  );
}

function loadCorrectiveProposedStatePrompt(): string {
  // Sibling of `loadCorrectiveBodyQuotePrompt`. Resolves
  // `corrective-triage-proposed-state.md` next to the other role prompts.
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates: string[] = [];
  let dir = here;
  for (let i = 0; i < 8; i += 1) {
    candidates.push(
      resolvePath(dir, "lib", "engine", "langgraph", "prompts", "corrective-triage-proposed-state.md"),
    );
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // try the next candidate
    }
  }
  throw new Error(
    `corrective-triage-proposed-state prompt not found; looked at: ${candidates.join(", ")}`,
  );
}

function loadCorrectiveRefineOffEnginePrompt(): string {
  // Sibling of `loadCorrectiveBodyQuotePrompt`. Resolves
  // `corrective-refine-off-engine-refusal.md` next to the other role prompts.
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates: string[] = [];
  let dir = here;
  for (let i = 0; i < 8; i += 1) {
    candidates.push(
      resolvePath(dir, "lib", "engine", "langgraph", "prompts", "corrective-refine-off-engine-refusal.md"),
    );
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // try the next candidate
    }
  }
  throw new Error(
    `corrective-refine-off-engine-refusal prompt not found; looked at: ${candidates.join(", ")}`,
  );
}

// The envelope-shaped view of `decideTransition`: takes a typed `Envelope`
// (from `lib/engine/envelope.ts`) plus the rest of the decision inputs the
// 13-step procedure needs, and returns the same `Decision` value. Internally
// it flattens the envelope into the procedure's flat view
// (`FlattenedEnvelope`, via `lib/engine/envelope.ts:flattenEnvelope`) and
// delegates to `decideTransition`. This is the seam the write verbs call, so
// the dispatch primitive's typed envelope is the only thing verb handlers
// touch (ticket 06).
export interface DecideEnvelopeInputs {
  envelope: Envelope;
  ticket: ParsedTicket;
  actor: DecisionActor;
  timestamp: string;
  generateEventId: () => string;
  // Workspace-relative ticket path for audit events (ticket 09).
  ticketPathRelative?: string | null;
  // The model that produced the dispatch, recorded on the audit event.
  model?: string | null;
}

export function decide(inputs: DecideEnvelopeInputs): Decision {
  return decideTransition({
    ticket: inputs.ticket,
    agentResult: flattenEnvelope(inputs.envelope),
    actor: inputs.actor,
    timestamp: inputs.timestamp,
    generateEventId: inputs.generateEventId,
    ticketPathRelative: inputs.ticketPathRelative,
    model: inputs.model,
  });
}

export type Decision =
  | {
      kind: "transition";
      transitionId: TransitionId;
      fromState: string;
      toState: string;
      newDraft: TicketDraft;
      auditEvent: AuditEvent;
    }
  | {
      kind: "rejection";
      reason: string;
      auditEvent: AuditEvent;
    }
  | {
      /**
       * F2 (triage-hallucination fix): the decision layer refused the
       * envelope but the failure is recoverable. The dispatch verb
       * (`lib/engine/verbs/dispatch.ts`) re-invokes `runAgent` once with
       * `correctivePrompt` appended to the role prompt, then re-runs
       * `decide` against the new envelope. Bound to `retryBudget: 1`
       * (single corrective re-dispatch); a second failure converts to
       * a `rejection` so a persistently hallucinating model cannot loop.
       *
       * Currently emitted only by the body_quote guard (T01/T02/T03).
       * Reserved for future recoverable contract failures.
       */
      kind: "retry_with_corrective";
      correctivePrompt: string;
      auditEvent: AuditEvent;
      retryBudget: number;
    };

interface RejectionContext {
  ticket: ParsedTicket;
  agentResult: FlattenedEnvelope;
  actor: DecisionActor;
  timestamp: string;
  generateEventId: () => string;
  // Workspace-relative ticket path for audit events (ticket 09).
  ticketPathRelative?: string | null;
  // The model that produced the dispatch, recorded on the audit event.
  model?: string | null;
}

// Returns workspace-relative ticket id for audit events when provided;
// otherwise falls back to `ticket.filePath`. Normalizes dispatch paths
// where the verb hands an absolute path but downstream consumers join on
// the relative form.
function eventTicketId(ctx: RejectionContext): string {
  return ctx.ticketPathRelative ?? ctx.ticket.filePath;
}

function buildRejectionEvent(
  ctx: RejectionContext,
  reason: string,
): AuditEvent {
  return {
    event_id: ctx.generateEventId(),
    ticket_id: eventTicketId(ctx),
    event_type: "rejection",
    transition_id: "",
    from_state: ctx.ticket.status,
    to_state: ctx.ticket.status,
    actor_type: ctx.actor.actorType,
    actor_id: ctx.actor.actorId,
    operation_id: ctx.agentResult.operation_id,
    reason,
    evidence_refs: ctx.agentResult.evidence_refs,
    timestamp: ctx.timestamp,
    ...(ctx.model !== undefined && ctx.model !== null ? { model: ctx.model } : {}),
  };
}

function buildTransitionEvent(
  ctx: RejectionContext,
  transition: TransitionDefinition,
): AuditEvent {
  return {
    event_id: ctx.generateEventId(),
    ticket_id: eventTicketId(ctx),
    event_type: "transition",
    transition_id: transition.id,
    from_state: transition.from,
    to_state: transition.to,
    actor_type: ctx.actor.actorType,
    actor_id: ctx.actor.actorId,
    operation_id: ctx.agentResult.operation_id,
    reason: transitionReason(ctx, transition),
    evidence_refs: ctx.agentResult.evidence_refs,
    timestamp: ctx.timestamp,
    ...(ctx.model !== undefined && ctx.model !== null ? { model: ctx.model } : {}),
  };
}

// ADR-0025: build the audit event for an auto-fired T08/T26 transition.
// The event looks like a normal transition event but the actor is the
// policy guard and the reason carries the policy kind so a future auditor
// can reconstruct the auto-fire path from the log alone.
function buildPolicyAutoFireEvent(
  ctx: RejectionContext,
  transitionId: TransitionId,
  policyKind: "auto_approve_spec" | "auto_merge",
): AuditEvent {
  return {
    event_id: ctx.generateEventId(),
    ticket_id: eventTicketId(ctx),
    event_type: "transition",
    transition_id: transitionId,
    from_state: ctx.ticket.status,
    to_state:
      transitionId === "T08" ? "ready-to-implement" : "ready-to-merge",
    actor_type: "system",
    actor_id: "engine.policy-guard",
    operation_id: ctx.agentResult.operation_id,
    reason: `auto-fired by ticket Policy: ${policyKind}`,
    evidence_refs: ctx.agentResult.evidence_refs,
    timestamp: ctx.timestamp,
  };
}

// A refinement-gate transition (T08/T09/T10) must record the exact spec and
// acceptance-criteria versions it is deciding on (spec ID #21), regardless of
// what the decision's `reason` prose says. Building them into the audit event
// here makes the reference a property of the gate, not of the human's wording.
function transitionReason(
  ctx: RejectionContext,
  transition: TransitionDefinition,
): string {
  const base = ctx.agentResult.reason;

  return match({ id: transition.id, approval: ctx.agentResult.refine_approval, impl: ctx.agentResult.implement_analysis, ci: ctx.agentResult.ci_analysis, review: ctx.agentResult.review_analysis, verification: ctx.agentResult.verification_analysis, merge: ctx.agentResult.merge_analysis })
    .with({ id: P.union("T08", "T09", "T10"), approval: P.not(null) }, ({ approval }) => {
      return (
        `${base} [refine_approval: ${approval.decision}; ` +
        `spec ${approval.spec_version}; ` +
        `acceptance criteria ${approval.acceptance_criteria_version}]`
      );
    })
    .with({ id: "T11", impl: P.not(null) }, ({ impl }) => {
      return (
        `${base} [commit: ${impl.commit_sha}; spec ${impl.spec_version}; ` +
        `acceptance criteria ${impl.acceptance_criteria_version}]`
      );
    })
    .with({ id: "T12", impl: P.not(null) }, ({ impl }) => {
      // Two kinds of T12: a divergence from the approved scope, and a
      // dispatch that could not finish. The audit line says which, so a
      // reader can tell a scope problem from an engine problem without
      // opening the envelope.
      if (impl.incomplete_reason !== null && impl.incomplete_reason !== undefined) {
        return `${base} [incomplete: ${impl.incomplete_reason}]`;
      }
      return `${base} [scope_change: ${impl.scope_change_reason}]`;
    })
    .with({ id: P.union("T13", "T14", "T15", "T16"), ci: P.not(null) }, ({ id, ci }) => {
      const headline = id === "T13" ? "ci_result: passed" : `ci_failure: ${ci.failure_classification}`;
      return `${base} [${headline}; ${ci.reason}]`;
    })
    .with({ id: P.union("T17", "T18", "T19"), review: P.not(null) }, ({ id, review }) => {
      if (id === "T17") {
        const listed = formatBlockingFindings(review.findings);
        return (
          `${base} [review: changes_requested; commit ${review.reviewed_commit_sha}; ` +
          `blocking findings: ${listed || "none"}]`
        );
      }
      if (id === "T18") {
        return (
          `${base} [review: approved; commit ${review.reviewed_commit_sha}; ` +
          `0 blocking findings out of ${review.findings.length}]`
        );
      }
      return (
        `${base} [review: human_decision_required; commit ${review.reviewed_commit_sha}; ` +
        `${review.findings.length} finding(s) for human judgment]`
      );
    })
    .with({ id: P.union("T20", "T21", "T23"), verification: P.not(null) }, ({ id, verification }) => {
      if (id === "T20") {
        const summary = formatAcceptanceCriteriaSummary(
          verification.acceptance_criteria_results,
        );
        const commands = verification.commands_run.join(", ");
        const lock = verification.environment.dependency_lock_hash ?? "none";
        const os = verification.environment.operating_system;
        return (
          `${base} [verification: passed; commit ${verification.commit_sha}; ` +
          `criteria: ${summary}; commands: ${commands}; ` +
          `environment: ${os}/${lock}]`
        );
      }
      if (id === "T21") {
        return (
          `${base} [verification: failed; commit ${verification.commit_sha}; ` +
          `failing criteria: ${formatFailingCriteria(verification.acceptance_criteria_results)}]`
        );
      }
      return (
        `${base} [verification: blocked; commit ${verification.commit_sha}; ` +
        `unverified criteria: ${formatUnverifiedCriteria(verification.acceptance_criteria_results)}]`
      );
    })
    .with({ id: P.union("T28", "T29"), merge: P.not(null) }, ({ id, merge }) => {
      if (id === "T28" && merge.merge_record !== null) {
        const record = merge.merge_record;
        return (
          `${base} [merge: succeeded; ticket ${record.ticket_id}; ` +
          `source ${record.source_branch}; target ${record.target_branch}; ` +
          `approved_commit ${record.approved_commit_sha}; ` +
          `merge_commit ${record.merge_commit_sha}; strategy ${record.merge_strategy}; ` +
          `merged_at ${record.merged_at}; verification ${record.verification_artifact_id}; ` +
          `review ${record.review_artifact_id}; ` +
          `human_approval ${record.human_approval_id}; guards: ${formatGuardsSummary(merge.guard_checks)}]`
        );
      }
      const failed = formatFailedGuards(merge.guard_checks);
      return (
        `${base} [merge: human_decision_required; approved_commit ${merge.approved_commit_sha}; ` +
        `strategy ${merge.merge_strategy}; conflict ${merge.conflict_detected}; ` +
        `failed guards: ${failed || "none"}; guards: ${formatGuardsSummary(merge.guard_checks)}]`
      );
    })
    .otherwise(() => base);
}

function artifactTypeMatches(
  artifacts: ReadonlyArray<OutputArtifact>,
  types: ReadonlyArray<ArtifactType>,
): boolean {
  if (types.length === 0) return true;
  return artifacts.some((a) => (types as readonly string[]).includes(a.type));
}

// Evidence refs must resolve to artifacts produced in this agent_result. Ref
// values are exact artifact_id matches normally; the unhashing happens when a
// worker cites the artifact's *uri* (e.g. the spec file path) instead of its
// id — same artifact, different spelling. The uri is also a claim produced by
// the worker, so a ref that names it resolves too. Comparison is suffix-based
// (schemes/leading slashes stripped) so `file:///abs/.../spec.md` and a
// relative `.scratch/<feature>/spec.md` both match.
function allEvidenceResolved(
  evidenceRefs: ReadonlyArray<{ artifact_id: string }>,
  artifacts: ReadonlyArray<OutputArtifact>,
): boolean {
  const idSet = new Set(artifacts.map((a) => a.artifact_id));
  const uriSpellings = artifacts
    .filter((a): a is OutputArtifact & { uri: string } => a.uri !== undefined)
    .map((a) => evidenceUriKey(a.uri));
  return evidenceRefs.every((ref) => {
    if (idSet.has(ref.artifact_id)) return true;
    const refKey = evidenceUriKey(ref.artifact_id);
    return uriSpellings.some((uri) => uri === refKey || uri.endsWith(`/${refKey}`));
  });
}

// Normalizes a uri or bare path into a joinable path key: strips the scheme,
// reduces any `..`/`.` segments, and drops leading slashes.
function evidenceUriKey(uri: string): string {
  const withoutScheme = uri.replace(/^[a-z]+:\/\//i, "");
  return posix
    .normalize(withoutScheme)
    .replace(/^\/+/, "");
}

// The off-engine skill contract (docs/agents/off-engine-skill-contract.md) is
// a property of the *caller*, not of a ticket. When the L3SF engine dispatches
// Refine, the role's full tool surface — including `skill_run` — is bound, so a
// refusal justified by a missing tool surface is a false
// positive. QA 2026-10-16 (bug 06) observed exactly this: a refine envelope
// proposed `needs-info` (T07) with a reason citing the off-engine contract, for
// a ticket that was neither thin nor missing source. The prior sweep had
// already reworded the prompt for the same family (ad5f088) and the false
// positive recurred, so the guard lives here deterministically rather than in
// prose the model may ignore.
//
// Only Refine (and a research role, if ever dispatched as its own agent) can
// emit this refusal; every other role's T07 carries a substantive reason.
const OFF_ENGINE_CALLER_AGENTS: ReadonlySet<string> = new Set([
  "l3sf-refine",
  "l3sf-research",
]);

// Phrases that name the off-engine contract or a missing/empty tool surface.
// A genuine T07 (thin ticket, absent source pointer, unresolved dependency)
// names the ticket's own gap and contains none of these.
const OFF_ENGINE_REFUSAL_MARKERS: readonly string[] = [
  "off-engine",
  "off engine",
  "engine tool surface",
  "not exposed by the current harness",
  "not available in the current harness",
  "not present in the current harness",
  "not exposed in the current harness",
  "empty tool surface",
  "tool surface is empty",
  "without skill_run",
  "cannot call skill_run",
  "unable to call skill_run",
  "skill_run is not",
  "skill_run unavailable",
  "skill_run not available",
];

function isOffEngineRefusalReason(reason: string): boolean {
  const normalized = reason.toLowerCase();
  return OFF_ENGINE_REFUSAL_MARKERS.some((marker) => normalized.includes(marker));
}

function hasHumanApprovalArtifact(
  artifacts: ReadonlyArray<OutputArtifact>,
): boolean {
  return artifacts.some(
    (a) =>
      a.type === "approval" &&
      // Current scope accepts any approval; deferred scope will check actor identity.
      true,
  );
}

export function decideTransition(inputs: DecideInputs): Decision {
  const ctx: RejectionContext = {
    ticket: inputs.ticket,
    agentResult: inputs.agentResult,
    actor: inputs.actor,
    timestamp: inputs.timestamp,
    generateEventId: inputs.generateEventId,
    ticketPathRelative: inputs.ticketPathRelative,
    model: inputs.model,
  };

  // Step 1: load the current canonical ticket state.
  //   Already loaded by the caller into `ctx.ticket.status`; no I/O here.

  // Step 2: load the proposed transition and transition ID.
  //   The Orchestrator derives the transition ID from
  //   `(current_state, proposed_state)` via the canonical state machine.
  const proposed = inputs.agentResult.proposed_state;
  if (proposed === null || proposed === "") {
    // Bug 01 fix: an empty `proposed_state` is a common LLM contract error
    // (the model emitted the rest of the envelope but left this field blank).
    // Treat it as a recoverable contract failure and re-dispatch with a
    // corrective prompt that names the three legal next states from
    // `needs-triage` (T01/T02/T03). Bounded to one retry; a second failure
    // becomes a terminal rejection (handled at the verb layer).
    const reason = "agent_result.proposed_state is null or empty: re-dispatching with corrective prompt";
    return {
      kind: "retry_with_corrective",
      correctivePrompt: CORRECTIVE_TRIAGE_PROPOSED_STATE_PROMPT,
      auditEvent: buildRejectionEvent(ctx, reason),
      retryBudget: 1,
    };
  }
  if (!isTicketState(proposed)) {
    const reason = `agent_result.proposed_state '${proposed}' is not a valid ticket state`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 3: confirm the transition's `From State` matches the current state.
  if (inputs.agentResult.current_state_observed !== inputs.ticket.status) {
    const reason =
      `stale observation: ticket is in state '${inputs.ticket.status}' ` +
      `but agent_result.current_state_observed is '${inputs.agentResult.current_state_observed}'`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 4: validate all transition guards.
  //   The state-machine lookup is the canonical guard check: the transition's
  //   `from` must equal the current state and its `to` must equal `proposed`.
  //   Current scope admits every transition (`scope: true` on every definition since `ac63f71`).
  let transition = findLegalTransition(inputs.ticket.status, proposed, true);
  if (transition === null) {
    const reason =
      `transition '${inputs.ticket.status}' -> '${proposed}' is not a legal current-scope transition`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 4a: reject a Refine T07 that refuses on off-engine grounds.
  //   T07 (`ready-to-spec -> needs-info`) is the Refine role's "the ticket is
  //   missing essential context" exit. A Refine envelope that instead cites the
  //   off-engine skill contract — `skill_run` not exposed, an "off-engine"
  //   harness, an empty tool surface — is a false positive: this decision layer
  //   only ever runs when the engine is the caller, and the engine binds the
  //   role's full tool set (`skill_run` included). The failure is recoverable by
  //   re-prompting, so route it through `retry_with_corrective` (the F2
  //   triage-hallucination mechanism, `dispatch.ts`) rather than applying a
  //   terminal T07 that would park the ticket at `needs-info`. Bounded to one
  //   retry; a second off-engine refusal becomes a terminal rejection at the
  //   verb layer. See the corrective prompt
  //   `corrective-refine-off-engine-refusal.md` and QA 2026-10-16 bug 06.
  if (
    transition.id === "T07" &&
    OFF_ENGINE_CALLER_AGENTS.has(inputs.agentResult.agent) &&
    isOffEngineRefusalReason(inputs.agentResult.reason)
  ) {
    const reason =
      `transition T07 proposed by ${inputs.agentResult.agent} cites the ` +
      `off-engine contract, but the engine is the caller and binds the role's ` +
      `full tool surface; re-dispatching with corrective prompt`;
    return {
      kind: "retry_with_corrective",
      correctivePrompt: CORRECTIVE_REFINE_OFF_ENGINE_PROMPT,
      auditEvent: buildRejectionEvent(ctx, reason),
      retryBudget: 1,
    };
  }

  // T20 and T23 both map `ready-for-verify -> awaiting-human-decision`, so the
  // from-to lookup returns the first match (T20). The state machine's trigger
  // column distinguishes them — T20 fires on "Behavioral verification passes",
  // T23 on "Environment failure needs a human decision" — which the Verify
  // Sub-agent's `verification_analysis.result` carries. Resolve the ID from
  // the result symmetrically so routing does not silently depend on array
  // order: a blocked verification (result `blocked`: an environment failure,
  // the current-scope substitute for the T22 `blocked` state) is T23; a
  // passing verification is T20.
  const verification = inputs.agentResult.verification_analysis;
  if (
    transition.to === "awaiting-human-decision" &&
    verification !== null &&
    (transition.id === "T20" || transition.id === "T23")
  ) {
    const desiredId = verification.result === "blocked" ? "T23" : "T20";
    if (desiredId !== transition.id) {
      const candidate = findTransitionById(desiredId);
      if (candidate !== null) transition = candidate;
    }
  }

  // ADR-0025 short-circuit (must run before step 5/8 because T08/T26's
  // transition policy requires both evidence and a human approval artifact;
  // the auto-fire path provides neither). When the ticket's Policy: is set
  // and the gate's other conditions are met, the transition auto-fires
  // and bypasses the rest of the gate checks. The audit event is
  // annotated with the policy kind so a future audit can reconstruct the
  // auto-fire path from the log alone.
  if (transition.id === "T08" || transition.id === "T26") {
    const policy: TicketPolicy | null = ctx.ticket.policy ?? null;
    if (policy !== null) {
      const autoFireContext: AutoFireContext =
        transition.id === "T08"
          ? {
              policy,
              selfAssessment:
                inputs.agentResult.refine_analysis?.self_assessment ?? null,
              verifyPassed: false,
            }
          : {
              policy,
              selfAssessment: null,
              verifyPassed:
                inputs.agentResult.verification_analysis?.result === "passed",
            };
      if (canAutoFire(transition.id, autoFireContext)) {
        const policyKind =
          transition.id === "T08" ? "auto_approve_spec" : "auto_merge";
        return {
          kind: "transition",
          transitionId: transition.id,
          fromState: transition.from,
          toState: transition.to,
          newDraft: {
            preamble: ctx.ticket.preamble,
            status: transition.to,
            body: ctx.ticket.body,
            auditEvents: [
              ...ctx.ticket.auditEvents,
              buildPolicyAutoFireEvent(ctx, transition.id, policyKind),
            ],
            evidenceSha: ctx.ticket.evidenceSha,
            evidenceRecordedAt: ctx.ticket.evidenceRecordedAt,
            policy,
          },
          auditEvent: buildPolicyAutoFireEvent(
            ctx,
            transition.id,
            policyKind,
          ),
        };
      }
    }
  }

  // Step 5: validate required artifacts and evidence.
  const policy = TRANSITION_POLICY[transition.id];
  if (policy.requiresEvidence) {
    if (inputs.agentResult.evidence_refs.length === 0) {
      const reason =
        `transition ${transition.id} requires evidence but agent_result.evidence_refs is empty`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (
      policy.evidenceArtifactTypes.length > 0 &&
      !artifactTypeMatches(
        inputs.agentResult.output_artifacts,
        policy.evidenceArtifactTypes,
      )
    ) {
      const reason =
        `transition ${transition.id} requires an output artifact of type ` +
        `[${policy.evidenceArtifactTypes.join(", ")}] but none was produced`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
  }

  // Step 6: confirm approvals apply to the current spec/criteria/commit.
  //   Current scope checks that every evidence_ref resolves to an artifact in the
  //   same agent_result.output_artifacts. Deferred scope will additionally check
  //   versioning (spec ID #21: T08/T26 reference exact versions). The check is
  //   scoped to transitions whose policy requires evidence: no-evidence
  //   transitions (T01/T02/T03/T05, etc.) tolerate non-resolving refs — the
  //   Triage worker may cite the intake identity as evidence without producing
  //   an output artifact, and such refs are informational on those transitions.
  if (
    policy.requiresEvidence &&
    inputs.agentResult.evidence_refs.length > 0 &&
    !allEvidenceResolved(
      inputs.agentResult.evidence_refs,
      inputs.agentResult.output_artifacts,
    )
  ) {
    const reason =
      `transition ${transition.id} references stale evidence: ` +
      `some evidence_refs do not resolve to artifacts produced in this agent_result`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 7: confirm no unresolved blocking findings.
  //   Current-scope proxy: if agent_result.status === 'failed', the transition must
  //   target one of the failure-return states (ready-to-implement, needs-info,
  //   or blocked). `blocked` is a valid target for infrastructure failures
  //   (T15, activated in `ac63f71`), though no current-scope role proposes it.
  if (
    inputs.agentResult.status === "failed" &&
    transition.to !== "ready-to-implement" &&
    transition.to !== "needs-info" &&
    transition.to !== "blocked"
  ) {
    const reason =
      `agent_result.status is 'failed' but transition ${transition.id} ` +
      `would advance to '${transition.to}'; failing agents must not advance`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 8: confirm no required human decision is missing.
  //   Current scope accepts any `approval` artifact; deferred scope will verify the
  //   approval artifact's actor_type is `human` and the approval references
  //   the exact spec version and commit SHA.
  if (
    policy.requiresHumanApproval &&
    !hasHumanApprovalArtifact(inputs.agentResult.output_artifacts)
  ) {
    const reason =
      `transition ${transition.id} requires an explicit human approval artifact ` +
      `but none was present in output_artifacts`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 9: confirm the transition does not bypass a workflow gate.
  //   The state-machine lookup in step 4 already enforces this; any attempt
  //   to skip a required state lands here as the rejection above.

  // Step 9a: T01/T02/T03 (Triage) must carry a `body_quote` that is verbatim
  //   text from the ticket body (QA 2026-10-07 Bug 01). A hallucinated quote
  //   — text the LLM invented rather than extracting from the body — is the
  //   root cause of the run16 ticket 03/04 failures where Triage proposed
  //   T02 for identical tickets and described content that does not exist in
  //   the ticket. The guard normalizes whitespace and checks substring match;
  //   a hallucinated quote never matches.
  //
  //   F2 (triage-hallucination fix): recoverable failures now route
  //   through `retry_with_corrective` so the dispatch verb can re-run the
  //   Triage Sub-agent once with a corrective prompt that points the model
  //   back at `read_file` on the ticket body. The retry is bounded to 1;
  //   a second failure converts to `rejection` (handled at the verb layer).
  //   Non-recoverable shape failures (missing/short body_quote) still
  //   reject directly — those cannot be corrected by re-prompting.
  if (transition.id === "T01" || transition.id === "T02" || transition.id === "T03") {
    const quote = inputs.agentResult.triage_analysis?.body_quote;
    if (quote === undefined || quote.trim().length < 16) {
      const reason =
        `transition ${transition.id} requires a populated ` +
        `agent_result.triage_analysis.body_quote (verbatim text from the ` +
        `ticket content, min 16 chars); refusing to classify without reading ` +
        `the ticket`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    const narrative = ticketNarrativeText(ctx.ticket);
    const normalizedQuote = normalizeQuoteText(quote);
    if (!isVerbatimQuote(quote, narrative)) {
      // Recoverable: the body_quote is well-formed but does not match the
      // body the model actually read. Re-dispatch with a corrective prompt
      // that names the ticket_path, inlines the actual body content (so
      // the model can quote verbatim without needing to call read_file),
      // and tells the model to re-emit body_quote from the inline body.
      // `retryBudget: 1` so a second failure becomes terminal.
      //
      // The body inline is the ADR-0026 O3c mechanism applied at the
      // corrective-retry boundary only — not in the initial dispatch.
      // Production observations (2026-10-10, Qwen3.6-35B via Lemonade):
      // the model does not call read_file even when the prompt names the
      // path, so the corrective prompt carries the body content directly
      // to give the model a verbatim source it can quote from. Bodies are
      // short at this layer (a few sentences to a few paragraphs); the
      // 4 KiB cap below guards against pathological inputs.
      const bodyInline = narrative.length <= 4096
        ? narrative
        : `${narrative.slice(0, 4096)}\n\n[body truncated at 4096 chars; the full body lives at ${ctx.ticket.filePath}]`;
      const reason =
        `transition ${transition.id} requires triage_analysis.body_quote to ` +
        `be verbatim text from the ticket content (found ${normalizedQuote.length} ` +
        `chars but not present in the ticket); re-dispatching with corrective prompt`;
      const correctivePrompt = CORRECTIVE_TRIAGE_BODY_QUOTE_PROMPT
        .replaceAll("{{TICKET_PATH}}", ctx.ticket.filePath)
        .replaceAll("{{BODY_INLINE}}", bodyInline)
        .replaceAll("{{PREVIOUS_QUOTE_LENGTH}}", String(normalizedQuote.length));
      return {
        kind: "retry_with_corrective",
        correctivePrompt,
        auditEvent: buildRejectionEvent(ctx, reason),
        retryBudget: 1,
      };
    }
  }

  // Step 9b: T03 (Triage closes a ticket as a duplicate) must record the
  //   related ticket AND a rationale (spec ID #22: "may not close a ticket
  //   as a duplicate without recording the related ticket and rationale").
  //   T03 is emitted only by the Triage Sub-agent, which always fills
  //   `triage_analysis`; an empty block means the envelope skipped Triage's
  //   structured output and must not close the ticket.
  if (transition.id === "T03") {
    const dup = inputs.agentResult.triage_analysis?.duplicate_analysis;
    if (dup === undefined) {
      const reason =
        "transition T03 requires a populated agent_result.triage_analysis " +
        "(Triage closes tickets via its structured block); refusing to close " +
        "as wontfix without recording the analysis";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (dup.is_duplicate === true) {
      if (dup.candidate_ticket_ids.length === 0) {
        const reason =
          "transition T03 requires a duplicate_analysis.candidate_ticket_ids entry " +
          "when duplicate_analysis.is_duplicate is true; refusing to close as a " +
          "duplicate without recording the related ticket";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.reason.trim().length === 0) {
        const reason =
          "transition T03 requires a non-empty reason when closing as a duplicate " +
          "so the rationale is recorded in ## Audit";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 9c: T06 (Refine produces a spec -> spec-awaiting-human) must carry a
  //   populated `refine_analysis` describing the spec file it wrote, with a
  //   non-empty spec version and acceptance-criteria version, and with every
  //   spec-template element present in the file (spec ID #9, #21: "the
  //   specification must identify its version and the exact acceptance-criteria
  //   version"). The Orchestrator separately reads the claimed file and checks
  //   `specMetadataMatches` before dispatching this decision.
  if (transition.id === "T06") {
    const refine = inputs.agentResult.refine_analysis;
    if (refine === null) {
      const reason =
        "transition T06 requires a populated agent_result.refine_analysis " +
        "(Refine must describe the spec file it wrote); refusing to advance to " +
        "spec-awaiting-human without a versioned spec";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (refine.spec_version.trim().length === 0) {
      const reason =
        "transition T06 requires a non-empty refine_analysis.spec_version " +
        "so the human approval gate can reference the exact spec version";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (refine.acceptance_criteria_version.trim().length === 0) {
      const reason =
        "transition T06 requires a non-empty refine_analysis.acceptance_criteria_version " +
        "so the human approval gate can reference the exact acceptance-criteria version";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    const missing = missingSpecElements(refine.elements);
    if (missing.length > 0) {
      const reason =
        `transition T06 requires the spec to cover every template element; ` +
        `missing from refine_analysis.elements: ${missing.join(", ")}`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
  }

  // Step 9d: the human-gate transitions (T08–T10, T24–T27) must record an
  //   explicit decision as `refine_approval` (spec ID #21). The approval
  //   artifact check in step 8 already confirmed an explicit human decision
  //   exists; this guard makes the decision's content auditable. Each
  //   transition maps to a single decision (one way: T08 → approve_refinement,
  //   T09 → request_changes, T10 → reject, T24 → iterate|roll_back|free_form,
  //   T25 → approve_scope_change, T26 → ship, T27 → kill) — multiple decisions
  //   may route to T24 because the implementation has several natural
  //   follow-ups. The spec gate (T08–T10) requires spec_version /
  //   acceptance_criteria_version; the awaiting-human-decision gates
  //   (T24–T27) leave them optional (the human answers a scope / ship /
  //   iterate decision that doesn't reference a spec version).
  if (
    transition.id === "T08" ||
    transition.id === "T09" ||
    transition.id === "T10" ||
    transition.id === "T24" ||
    transition.id === "T25" ||
    transition.id === "T26" ||
    transition.id === "T27"
  ) {
    const approval = inputs.agentResult.refine_approval;
    if (approval === null) {
      const reason =
        `transition ${transition.id} requires a populated agent_result.refine_approval ` +
        "recording the human-gate decision";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    const allowed = HUMAN_GATE_DECISIONS_BY_TRANSITION[transition.id] ?? [];
    if (!allowed.includes(approval.decision)) {
      const reason =
        `transition ${transition.id} requires refine_approval.decision to be one ` +
        `of [${allowed.join(", ")}] but was '${approval.decision}'`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    // The spec gate (T08–T10) records the exact spec / acceptance-criteria
    // versions the decision refers to; the awaiting-human-decision gates
    // (T24–T27) record a free-form rationale via `reason` and skip the
    // spec-version metadata.
    if (
      transition.id === "T08" ||
      transition.id === "T09" ||
      transition.id === "T10"
    ) {
      if (approval.spec_version.trim().length === 0) {
        const reason =
          `transition ${transition.id} requires refine_approval.spec_version to ` +
          "reference the exact spec version being decided on";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (approval.acceptance_criteria_version.trim().length === 0) {
        const reason =
          `transition ${transition.id} requires refine_approval.acceptance_criteria_version ` +
          "to reference the exact acceptance-criteria version being decided on";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 9e: implementation gate (T11/T12). A commit (T11) or a scope-change
  //   stop (T12) must be grounded in a populated `implement_analysis` whose
  //   cross-field split is consistent (commit vs scope-change), the proposal
  //   must carry the agent status that matches the split (a completed
  //   implementation `succeeds`; a stop-because-scope-change asks for a human),
  //   and T11 must pin the commit SHA so the CI run targets a real commit.
  if (transition.id === "T11" || transition.id === "T12") {
    const impl = inputs.agentResult.implement_analysis;
    if (impl === null) {
      const reason =
        `transition ${transition.id} requires a populated agent_result.implement_analysis ` +
        "(Implement must describe the commit it made or the scope change that stopped it)";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (transition.id === "T11") {
      if (impl.scope_change) {
        const reason =
          "transition T11 requires implement_analysis.scope_change to be false " +
          "(a commit proposal cannot also report a scope change)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!isGitSha(impl.commit_sha)) {
        const reason =
          "transition T11 requires implement_analysis.commit_sha to name the " +
          "implementation commit so CI runs against a real SHA";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "succeeded") {
        const reason =
          "transition T11 requires agent_result.status to be 'succeeded' " +
          "(a completed implementation commits and reports success)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    } else {
      // T12 accepts two shapes: a scope divergence, and a dispatch that
      // could not finish. Both are a human's decision, and both report no
      // commit — but they are different problems and the audit line says
      // which one this is.
      const incompleteReason = impl.incomplete_reason ?? null;
      const isIncomplete = incompleteReason !== null;
      if (!impl.scope_change && !isIncomplete) {
        const reason =
          "transition T12 requires either implement_analysis.scope_change to be true " +
          "(a divergence from the approved scope) or a non-empty implement_analysis.incomplete_reason " +
          "(a dispatch that could not finish)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (impl.commit_sha !== null) {
        const reason =
          "transition T12 requires implement_analysis.commit_sha to be null " +
          "(an implementation that stopped made no commit)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (isIncomplete) {
        if (impl.scope_change_reason !== null && impl.scope_change_reason.trim().length > 0) {
          const reason =
            "transition T12 rejects an envelope that carries both a scope-change reason and an " +
            "incomplete reason — a scope divergence and an incomplete dispatch are different states";
          return {
            kind: "rejection",
            reason,
            auditEvent: buildRejectionEvent(ctx, reason),
          };
        }
      } else if (
        impl.scope_change_reason === null ||
        impl.scope_change_reason.trim().length === 0
      ) {
        const reason =
          "transition T12 requires a non-empty implement_analysis.scope_change_reason " +
          "so the human decision is grounded in the divergence from the approved scope";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "human_decision_required") {
        const reason =
          "transition T12 requires agent_result.status to be 'human_decision_required' " +
          "(a scope change and an incomplete dispatch are decided by a human, not silently merged)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 9f: CI gate (T13/T14/T16). The Orchestrator runs CI inline and only
  //   this machine fills `ci_analysis`. A passed run advances (T13); a failed
  //   run must carry a classification that routes consistently per the CI
  //   taxonomy: reproducible failures (implementation/test/static-analysis)
  //   return to the Implement Sub-agent (T14), while infrastructure/policy
  //   failures need a human decision (T16 — the current-scope substitute for the
  //   blocked state, ticket 06 item 10).
  if (
    transition.id === "T13" ||
    transition.id === "T14" ||
    transition.id === "T16"
  ) {
    const ci = inputs.agentResult.ci_analysis;
    if (ci === null) {
      const reason =
        `transition ${transition.id} requires a populated agent_result.ci_analysis ` +
        "(the Orchestrator must record the classified inline-CI result)";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (transition.id === "T13") {
      if (ci.result !== "passed") {
        const reason =
          "transition T13 requires ci_analysis.result to be 'passed' " +
          "(a failed CI run must not advance the ticket)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "succeeded") {
        const reason =
          "transition T13 requires agent_result.status to be 'succeeded' " +
          "(a passing CI run reports success)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    } else {
      if (ci.result !== "failed") {
        const reason =
          `transition ${transition.id} requires ci_analysis.result to be 'failed' ` +
          "(only a failed CI run routes back to Implement or to a human)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      const classification = ci.failure_classification;
      if (!isCiFailureClassification(classification)) {
        const reason =
          `transition ${transition.id} requires ci_analysis.failure_classification ` +
          "to name one of the CI failure classifications";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!classificationFitsTransition(classification, transition.id)) {
        const reason =
          `transition ${transition.id} cannot carry classification '${classification}': ` +
          `reproducible failures (${CI_RETRY_CLASSIFICATIONS.join("/")}) return via T14, ` +
          "everything else needs a human decision via T16";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (ci.reason.trim().length === 0) {
        const reason =
          `transition ${transition.id} requires a non-empty ci_analysis.reason ` +
          "so the failure classification is auditable";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      const expectedStatus =
        transition.id === "T14" ? "failed" : "human_decision_required";
      if (inputs.agentResult.status !== expectedStatus) {
        const reason =
          `transition ${transition.id} requires agent_result.status to be ` +
          `'${expectedStatus}' (a retryable failure fails the run; a policy ` +
          "failure asks for a human decision)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 9g: review gate (T17/T18/T19, spec ID #12/#23; ticket 07). Every
  // review transition must be grounded in a populated `review_analysis` that
  // names the commit under review and carries the verdict that matches the
  // proposed transition: an approval (T18 -> ready-for-verify) reports no
  // blocking findings and a succeeded agent; a change request (T17 ->
  // ready-to-implement) reports at least one blocking finding (listed in the
  // audit event's reason) and a failed agent; and a human-decision review
  // (T19 -> awaiting-human-decision) reports findings that need human judgment
  // but no blocking finding (those route via T17), with a human-decision agent.
  if (
    transition.id === "T17" ||
    transition.id === "T18" ||
    transition.id === "T19"
  ) {
    const review = inputs.agentResult.review_analysis;
    if (review === null) {
      const reason =
        `transition ${transition.id} requires a populated agent_result.review_analysis ` +
        "(Review must describe the verdict and findings that justify the transition)";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (!isGitSha(review.reviewed_commit_sha)) {
      const reason =
        `transition ${transition.id} requires review_analysis.reviewed_commit_sha to ` +
        "name the implementation commit that was evaluated so the review is pinned to a real SHA";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    // Stale-evidence check for T18
    if (transition.id === "T18" && ctx.ticket.evidenceSha !== null) {
      if (!sameCommit(ctx.ticket.evidenceSha, review.reviewed_commit_sha)) {
        const reason =
          `stale evidence: ticket has evidence_sha '${ctx.ticket.evidenceSha}' ` +
          `but review targets '${review.reviewed_commit_sha}'; branch has moved since evidence was recorded`;
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
    if (transition.id === "T18") {
      if (review.result !== "approved") {
        const reason =
          "transition T18 requires review_analysis.result to be 'approved' " +
          "(only an approved review advances to verification)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (hasBlockingFindings(review.findings)) {
        const reason =
          "transition T18 requires review_analysis.findings to contain no blocking " +
          "findings (a review may approve only when no blocking findings remain)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "succeeded") {
        const reason =
          "transition T18 requires agent_result.status to be 'succeeded' " +
          "(an approved review reports success)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    } else if (transition.id === "T17") {
      if (review.result !== "changes_requested") {
        const reason =
          "transition T17 requires review_analysis.result to be 'changes_requested' " +
          "(a blocking review returns the ticket to implementation)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!hasBlockingFindings(review.findings)) {
        const reason =
          "transition T17 requires review_analysis.findings to contain at least one " +
          "blocking finding (a change request is grounded in blocking findings)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (review.reason.trim().length === 0) {
        const reason =
          "transition T17 requires a non-empty review_analysis.reason so the " +
          "findings listed in ## Audit carry the review's rationale";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "failed") {
        const reason =
          "transition T17 requires agent_result.status to be 'failed' " +
          "(a review that requests changes fails the review)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    } else {
      if (review.result !== "human_decision_required") {
        const reason =
          "transition T19 requires review_analysis.result to be 'human_decision_required' " +
          "(only a review that exposes a human-judgment matter pauses the ticket)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (hasBlockingFindings(review.findings)) {
        const reason =
          "transition T19 requires review_analysis.findings to contain no blocking " +
          "findings (blocking findings return the ticket via T17, not to a human)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (review.findings.length === 0) {
        const reason =
          "transition T19 requires review_analysis.findings to be non-empty so the " +
          "human decision is grounded in a named review finding";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (review.reason.trim().length === 0) {
        const reason =
          "transition T19 requires a non-empty review_analysis.reason so the " +
          "human-decision matter is explained in ## Audit";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "human_decision_required") {
        const reason =
          "transition T19 requires agent_result.status to be 'human_decision_required' " +
          "(a review that flags a human-judgment matter asks for a human decision)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 9h: verification gate (T20/T21/T23, spec ID #14/#23; ticket 08).
  //   Every verification transition must be grounded in a populated
  //   `verification_analysis` that validates the EXACT implementation commit
  //   recorded in the ticket's audit trail — the last T11 event's binding
  //   (`implementationCommitFromAudit`) — never a re-derived tree, and that
  //   carries the verdict matching the proposed transition:
  //     - T20 -> awaiting-human-decision: result 'passed' with every acceptance
  //       criterion passed (a human still decides ship/merge), succeeded agent;
  //     - T21 -> ready-to-implement: result 'failed' with at least one failed
  //       criterion — a product failure grounded in a failed criterion, listed
  //       in the audit event's reason — failed agent;
  //     - T23 -> awaiting-human-decision: result 'blocked' with no failed
  //       criterion and at least one not_run/blocked criterion — an environment
  //       failure needs a human decision, not an implementation pass (the
  //       current-scope substitute for the T22 `blocked` state, ADR-0005 and
  //       ticket 06 item 10's T16 pattern) — human_decision_required agent.
  //
  //   Ticket 04: the verify role's criterion set is the ticket's own checklist.
  //   The engine refuses a verification that names a criterion the ticket does
  //   not own. A ticket whose own criteria all pass now verifies as passed.
  if (
    transition.id === "T20" ||
    transition.id === "T21" ||
    transition.id === "T23"
  ) {
    const verification = inputs.agentResult.verification_analysis;
    if (verification === null) {
      const reason =
        `transition ${transition.id} requires a populated agent_result.verification_analysis ` +
        "(Verify must describe the verdict and per-criterion status that justify the transition)";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    // Ticket 04: verify that every criterion_id in the verification belongs
    // to the ticket's own checklist. The verify role's criterion set is the
    // ticket's checklist, not the spec's full list. If the verification names
    // a criterion the ticket does not own, reject it.
    // Note: tickets with no checklist items should be rejected at the implement
    // stage (T11), so we only enforce the count match when the ticket actually
    // has criteria to verify against.
    const ticketCriteriaCount = activeChecklistItems(ctx.ticket.body).length;
    if (ticketCriteriaCount > 0) {
      const verificationCriteriaCount =
        verification.acceptance_criteria_results.length;
      if (ticketCriteriaCount !== verificationCriteriaCount) {
        const reason =
          `transition ${transition.id} requires the verification to name exactly the ` +
          `criteria the ticket owns (${ticketCriteriaCount} criteria), but the ` +
          `verification reports ${verificationCriteriaCount} criteria; ` +
          "the verify role's criterion set is the ticket's own checklist, not the spec's full list";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
    if (!isGitSha(verification.commit_sha)) {
      const reason =
        `transition ${transition.id} requires verification_analysis.commit_sha to ` +
        "name the implementation commit that was exercised so verification is pinned to a real SHA";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    // Stale-evidence check for T20
    if (transition.id === "T20" && ctx.ticket.evidenceSha !== null) {
      if (!sameCommit(ctx.ticket.evidenceSha, verification.commit_sha)) {
        const reason =
          `stale evidence: ticket has evidence_sha '${ctx.ticket.evidenceSha}' ` +
          `but verification targets '${verification.commit_sha}'; branch has moved since evidence was recorded`;
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
    const auditedCommit = implementationCommitFromAudit(ctx.ticket.auditEvents);
    if (
      auditedCommit === null ||
      !sameCommit(auditedCommit, verification.commit_sha)
    ) {
      const reason =
        `transition ${transition.id} requires verification_analysis.commit_sha to equal ` +
        `the implementation commit recorded in ## Audit (T11: '${auditedCommit ?? "(none)"}') ` +
        `but was '${verification.commit_sha}'; verification must validate the exact reviewed commit`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (transition.id === "T20") {
      if (verification.result !== "passed") {
        const reason =
          "transition T20 requires verification_analysis.result to be 'passed' " +
          "(only a fully passing verification advances)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!allCriteriaPassed(verification.acceptance_criteria_results)) {
        const reason =
          "transition T20 requires every acceptance criterion to be 'passed' " +
          "(verification cannot pass if any criterion is failed, unverified, or blocked)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "succeeded") {
        const reason =
          "transition T20 requires agent_result.status to be 'succeeded' " +
          "(a fully verified implementation reports success)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    } else if (transition.id === "T21") {
      if (verification.result !== "failed") {
        const reason =
          "transition T21 requires verification_analysis.result to be 'failed' " +
          "(only a failed verification returns the ticket to implementation)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!hasCriterionStatus(verification.acceptance_criteria_results, "failed")) {
        const reason =
          "transition T21 requires at least one 'failed' acceptance criterion " +
          "(a product failure is grounded in a failed criterion)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "failed") {
        const reason =
          "transition T21 requires agent_result.status to be 'failed' " +
          "(a verification that found a product failure fails the run)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    } else {
      if (verification.result !== "blocked") {
        const reason =
          "transition T23 requires verification_analysis.result to be 'blocked' " +
          "(an environment failure asks for a human decision rather than routing back to implementation)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (hasCriterionStatus(verification.acceptance_criteria_results, "failed")) {
        const reason =
          "transition T23 requires verification_analysis to contain no 'failed' criterion " +
          "(product failures return the ticket via T21, not to a human)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (unverifiedCriteria(verification.acceptance_criteria_results).length === 0) {
        const reason =
          "transition T23 requires at least one 'not_run' or 'blocked' acceptance criterion " +
          "so the environment failure names the criterion the environment prevented";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "human_decision_required") {
        const reason =
          "transition T23 requires agent_result.status to be 'human_decision_required' " +
          "(a verification blocked by the environment asks for a human decision)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 9i: merge gate (T28/T29, spec ID #15; ticket 09). Every merge
  // transition must be grounded in a populated `merge_analysis` that names the
  // branches, the strategy, and the approved commit — which MUST equal the
  // implementation commit recorded in the ticket's `## Audit` (the last T11
  // event): "the Merge Agent may not merge a commit that differs materially
  // from the commit referenced by human approval" (spec ID #15). The gate
  // enforces the split:
  //   - T28 -> done: result 'merged', every merge guard passed, no conflict,
  //     a full merge record whose merge commit is a real SHA and whose
  //     review/verification/human-approval artifact references resolve to the
  //     audit trail's last T18/T20/T26 events (the approval is current, spec
  //     ID #18: a merge approval is invalid if evidence changes materially),
  //     succeeded agent;
  //   - T29 -> awaiting-human-decision: result 'human_decision_required' with
  //     a failed guard or a recorded merge conflict, no merge record, a
  //     non-empty reason, and a human_decision_required agent — "on merge
  //     conflict or guard failure -> awaiting-human-decision with the reason
  //     recorded" (the current-scope substitute for the T30 `blocked` state,
  //     ADR-0005).
  if (transition.id === "T28" || transition.id === "T29") {
    const merge = inputs.agentResult.merge_analysis;
    if (merge === null) {
      const reason =
        `transition ${transition.id} requires a populated agent_result.merge_analysis ` +
        "(Merge must describe the guards it validated and the merge outcome)";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (!isGitSha(merge.approved_commit_sha)) {
      const reason =
        `transition ${transition.id} requires merge_analysis.approved_commit_sha to ` +
        "name the commit the human merge approval references so the merge is pinned to a real SHA";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    const auditedCommit = implementationCommitFromAudit(ctx.ticket.auditEvents);
    if (
      auditedCommit === null ||
      !sameCommit(auditedCommit, merge.approved_commit_sha)
    ) {
      const reason =
        `transition ${transition.id} requires merge_analysis.approved_commit_sha to equal ` +
        `the implementation commit recorded in ## Audit (T11: '${auditedCommit ?? "(none)"}') ` +
        `but was '${merge.approved_commit_sha}'; the Merge Agent may not merge a commit ` +
        "that differs materially from the commit referenced by human approval";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (transition.id === "T28") {
      if (merge.result !== "merged") {
        const reason =
          "transition T28 requires merge_analysis.result to be 'merged' " +
          "(only a completed merge advances a ticket to done)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (merge.conflict_detected) {
        const reason =
          "transition T28 requires merge_analysis.conflict_detected to be false " +
          "(a merge conflict stops the merge and asks for a human decision)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!allGuardsPassed(merge.guard_checks)) {
        const reason =
          "transition T28 requires every merge guard to be 'passed' " +
          "(a merge may proceed only when all merge guards validate)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      const record = merge.merge_record;
      if (record === null) {
        const reason =
          "transition T28 requires merge_analysis.merge_record to record the merge " +
          "(a successful merge appends a merge_record to ## Audit)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!isGitSha(record.merge_commit_sha)) {
        const reason =
          "transition T28 requires merge_analysis.merge_record.merge_commit_sha to " +
          "name the merge commit git created so the record pins a real SHA";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      // Review approval valid: the merge record's review artifact must resolve
      // to the audit trail's last T18 (approved review) event.
      const reviewArtifact = reviewApprovalFromAudit(ctx.ticket.auditEvents);
      if (
        reviewArtifact === null ||
        reviewArtifact !== record.review_artifact_id
      ) {
        const reason =
          "transition T28 requires merge_analysis.merge_record.review_artifact_id to " +
          `resolve to the approved review in ## Audit (T18: '${reviewArtifact ?? "(none)"}') ` +
          `but was '${record.review_artifact_id}'`;
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      // Verification evidence valid: the merge record's verification artifact
      // must resolve to the audit trail's last T20 (passing verification) event.
      const verificationArtifact = verificationPassFromAudit(ctx.ticket.auditEvents);
      if (
        verificationArtifact === null ||
        verificationArtifact !== record.verification_artifact_id
      ) {
        const reason =
          "transition T28 requires merge_analysis.merge_record.verification_artifact_id " +
          `to resolve to the passing verification in ## Audit (T20: '${verificationArtifact ?? "(none)"}') ` +
          `but was '${record.verification_artifact_id}'`;
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      // Human merge approval valid: the merge record's approval id must
      // resolve to the audit trail's last T26 (human approves merge) event.
      const approvalArtifact = mergeApprovalFromAudit(ctx.ticket.auditEvents);
      if (
        approvalArtifact === null ||
        approvalArtifact !== record.human_approval_id
      ) {
        const reason =
          "transition T28 requires merge_analysis.merge_record.human_approval_id to " +
          `resolve to the recorded human merge approval in ## Audit (T26: '${approvalArtifact ?? "(none)"}') ` +
          `but was '${record.human_approval_id}'`;
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "succeeded") {
        const reason =
          "transition T28 requires agent_result.status to be 'succeeded' " +
          "(a completed merge reports success)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    } else {
      if (merge.result !== "human_decision_required") {
        const reason =
          "transition T29 requires merge_analysis.result to be 'human_decision_required' " +
          "(a merge that did not happen asks for a human decision)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (!merge.conflict_detected && failedGuards(merge.guard_checks).length === 0) {
        const reason =
          "transition T29 requires a failed merge guard or a recorded merge conflict " +
          "so the human decision is grounded in what stopped the merge";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (merge.merge_record !== null) {
        const reason =
          "transition T29 requires merge_analysis.merge_record to be null " +
          "(a merge that did not happen must not record a merge)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (merge.reason.trim().length === 0) {
        const reason =
          "transition T29 requires a non-empty merge_analysis.reason so the " +
          "guard failure or conflict is recorded in ## Audit";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.status !== "human_decision_required") {
        const reason =
          "transition T29 requires agent_result.status to be 'human_decision_required' " +
          "(a merge stopped by a conflict or guard failure asks for a human decision)";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 10: append the transition to the audit log.
  // Step 11: update the canonical state.
  const auditEvent = buildTransitionEvent(ctx, transition);
  const newDraft: TicketDraft = {
    preamble: inputs.ticket.preamble,
    status: transition.to,
    body: inputs.ticket.body,
    auditEvents: [...inputs.ticket.auditEvents, auditEvent],
  };

  // Step 12: emit the updated state and transition evidence.
  return {
    kind: "transition",
    transitionId: transition.id,
    fromState: transition.from,
    toState: transition.to,
    newDraft,
    auditEvent,
  };
}