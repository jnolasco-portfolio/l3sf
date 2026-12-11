// Refine Sub-agent output schema (spec ID #9, #21, #33).
// The Refine Sub-agent emits a `RefineAnalysis` block describing the spec file
// it wrote (path, version, the exact acceptance-criteria version the spec
// carries, and the template sections present). The Orchestrator enforces the
// guards in orchestrator-decide.ts: T06 (ready-to-spec -> spec-awaiting-human)
// requires a populated `refine_analysis` with a versioned spec covering every
// template element.
//
// The human refinement gate (T08/T09/T10) is recorded via a `RefineApproval`
// block carrying `decision` (one of REFINEMENT_DECISIONS — `approve_refinement`
// | `request_changes` | `reject`) plus the exact spec and acceptance-criteria
// versions the decision refers to (spec ID #21: approval must reference the
// exact versions).
//
// `l3sf answer-gate` (ticket 04) records the four human gates via a
// `human_gate` envelope. The decision vocabulary there is the union of
// REFINEMENT_DECISIONS and the awaiting-human-decision gates
// (approve_scope_change, roll_back, ship, iterate, kill); the envelope's
// Zod schema (lib/engine/envelope.ts) accepts `HumanGateDecision`. The
// orchestrator's 13-step procedure maps each decision to one of the seven
// current-scope human-gate transitions (T08–T10, T24–T27) via the step 9d
// decision-by-transition table (routing itself is step 4, keyed on
// proposed_state + current_state_observed).
export const SPEC_ELEMENTS = [
  "problem_statement",
  "proposed_solution",
  "out_of_scope",
  "user_stories",
  "functional_requirements",
  "non_functional_requirements",
  "testing_strategy",
  "testable_acceptance_criteria",
  "edge_cases",
  "error_handling_requirements",
  "external_dependencies",
  "codebase_anchors",
  "data_and_migration_considerations",
  "security_and_privacy_considerations",
  "observability_requirements",
  "rollback_considerations",
  "applicable_adrs",
  "open_questions",
] as const;

export type SpecElement = (typeof SPEC_ELEMENTS)[number];

// Changelog entry for spec revisions (ADR-0015 / G3). Refine appends one
// entry per `spec_version` bump; the entry records what changed, which
// version was bumped, and why. The entry is stored in `spec.md ## Changelog`
// and parsed by `parseChangelog` in `lib/refine-spec.ts`.
export interface ChangelogEntry {
  // The spec_version this entry records. e.g. "1.1.0".
  spec_version: string;
  // The acceptance_criteria_version at the time of this entry.
  acceptance_criteria_version: string;
  // Date the entry was written (ISO 8601).
  date: string;
  // Human-readable summary of what changed. e.g.
  // "Tightened FR-2 to reference persisted store".
  summary: string;
  // Which sections changed. Populated when the body changed; empty when
  // only versions bumped. e.g. ["functional_requirements", "open_questions"].
  affected_sections: string[];
  // Research-phase provenance (ADR-0017). Populated when the research phase
  // ran; null when it was skipped or unavailable. Optional for callers that
  // don't have research metadata.
  research?: ChangelogResearchProvenance | null;
  // The gate or event that triggered the revision. e.g.
  // "T06 initial spec", "T09 request_changes", "T08 approved".
  trigger: string;
}

// Research-phase provenance for a changelog entry (ADR-0017). Counts of the
// calls the l3sf-research sub-skill made and the codebase anchors it
// returned. Empty when the research phase was skipped.
//
// `context7_queries` counts the queries the phase ATTEMPTED. Before the two
// counts were distinguished, the counter incremented in both the success
// path and the failure path, so the stamp reported the same number whether
// every lookup had succeeded or every one had failed. `context7_resolved`
// counts the ones that actually succeeded, so a reader can tell whether the
// spec's bindings came from a live lookup or from a fallback.
//
// `context7_resolved` is `null` for a stamp written before the two counts
// were distinguished: that form carried one number and cannot say how many
// of the attempts succeeded. `null` means unknown, not zero.
export interface ChangelogResearchProvenance {
  context7_queries: number;
  context7_resolved: number | null;
  web_searches: number;
  codebase_anchors: number;
}

// Renders the provenance as the canonical one-line stamp. One home for the
// form, so the spec header, the changelog entry, and the ticket's
// `**Research:**` line cannot drift apart.
//
// A `context7_resolved` of `null` renders the pre-split form (one number),
// which is what a spec written before the split carries. The parser reads
// that form back as unknown, so a round trip does not invent a number.
export function formatResearchProvenance(
  provenance: ChangelogResearchProvenance,
): string {
  const resolved =
    provenance.context7_resolved === null
      ? ""
      : `, context7_resolved=${provenance.context7_resolved}`;
  return (
    `context7=${provenance.context7_queries} queries${resolved}, ` +
    `web_search=${provenance.web_searches} queries, ` +
    `anchors=${provenance.codebase_anchors}`
  );
}

// Canonical `## ` heading for the changelog section. Matched case-insensitively
// in `parseChangelog`.
export const CHANGELOG_HEADING = "## Changelog";

// Pattern matching a changelog entry heading `### [<version>] <date>`
// followed by one-or-more `**Key:** value` fields. The parser reads entries
// in descending date order (newest first); each entry must have `spec_version`
// and `date` to be considered valid.
export const CHANGELOG_ENTRY_PATTERN =
  /^###\s+\[([^\]]+)\]\s+(.+?)\s*$/m;
// Pattern matching a `**Key:** value` field line. The format is
// `**Key:** value` (colon BEFORE the closing `**`), e.g.
// `**Summary:** Tightened FR-2`. The writer and parser agree on this
// syntax; the pattern is exported so neither side can drift.
export const CHANGELOG_FIELD_PATTERN =
  /^\*\*(.+?):\*\*\s*(.+?)\s*$/m;

// Per-AC provenance markers (ADR-0014). Refine writes these inline in
// `spec.md ## Testable Acceptance Criteria`; the Engine strips them when
// rendering the ticket body's `- [ ]` checklist. The marker is a stable
// machine-readable tag, not a free-form word — `parseAcceptanceCriteriaFromSpec`
// in `lib/ticket-file.ts` reads only these exact strings.
//
//   lifted                — verbatim from the source (ticket body or parent spec)
//   refined               — refine tightened wording; original lives in `## Source notes`
//   appended              — added by the human during a T09 request_changes round
//   dropped               — moved to the body checklist's `### Dropped` subsection
//   lifted-from-source    — verbatim from the parent spec via source-pointer-lift (ADR-0018)
//   researched            — grounded by the l3sf-research sub-skill (ADR-0017)
export const ACCEPTANCE_CRITERION_MARKERS = [
  "lifted",
  "refined",
  "appended",
  "dropped",
  "lifted-from-source",
  "researched",
] as const;

export type AcceptanceCriterionMarker =
  (typeof ACCEPTANCE_CRITERION_MARKERS)[number];

// Inline marker syntax. The pattern matches `_(<marker>)_` (markdown italic
// with a single-word marker) at the end of an AC line. The pattern is
// exported so the writer and the parser cannot disagree on the syntax.
export const ACCEPTANCE_CRITERION_MARKER_PATTERN =
  / _\((lifted|refined|appended|dropped|lifted-from-source|researched)\)_$/;

// Canonical `## ` heading for each spec-template element. The Refine Sub-agent
// must use these headings verbatim so the spec file is machine-inspectable.
export const SPEC_SECTION_HEADINGS: Record<SpecElement, string> = {
  problem_statement: "Problem Statement",
  proposed_solution: "Proposed Solution",
  out_of_scope: "Out of Scope",
  user_stories: "User Stories",
  functional_requirements: "Functional Requirements",
  non_functional_requirements: "Non-Functional Requirements",
  testing_strategy: "Testing Strategy",
  testable_acceptance_criteria: "Testable Acceptance Criteria",
  edge_cases: "Edge Cases",
  error_handling_requirements: "Error-Handling Requirements",
  external_dependencies: "External Dependencies",
  codebase_anchors: "Codebase Anchors",
  data_and_migration_considerations: "Data and Migration Considerations",
  security_and_privacy_considerations: "Security and Privacy Considerations",
  observability_requirements: "Observability Requirements",
  rollback_considerations: "Rollback Considerations",
  applicable_adrs: "Applicable ADRs",
  open_questions: "Open Questions",
};

export interface RefineAnalysis {
  // Path to the spec file the Refine Sub-agent wrote, relative to the repo root.
  spec_path: string;
  spec_version: string;
  // The exact acceptance-criteria version the spec file carries on its own
  // frontmatter; must match `spec_version`'s companion version.
  acceptance_criteria_version: string;
  // The template sections present in the spec file. For T06 the Orchestrator
  // requires every SPEC_ELEMENTS entry.
  elements: SpecElement[];
  // Self-assessment block (ADR-0025). Optional for backward compatibility
  // with refine envelopes emitted before the field was added. T08 reads
  // `isCleanSelfAssessment` to decide whether `Policy.auto_approve_spec`
  // is honored; tickets without a self_assessment never auto-fire.
  self_assessment?: RefineSelfAssessment;
}

// Refine self-assessment block (ADR-0025, ticket 02). The Refine Sub-agent
// emits this on every T06 output. T08 reads `isCleanSelfAssessment` to
// decide whether the ticket's `auto_approve_spec` flag is honored.
export const SELF_ASSESSMENT_SCOPE_VALUES = [
  "in_scope",
  "out_of_scope",
  "scope_change_required",
] as const;

export type SelfAssessmentScope =
  (typeof SELF_ASSESSMENT_SCOPE_VALUES)[number];

export const SELF_ASSESSMENT_AC_COVERAGE_VALUES = [
  "complete",
  "partial",
  "missing",
] as const;

export type SelfAssessmentAcCoverage =
  (typeof SELF_ASSESSMENT_AC_COVERAGE_VALUES)[number];

export interface RefineSelfAssessment {
  scope: SelfAssessmentScope;
  ac_coverage: SelfAssessmentAcCoverage;
  adr_refs: string[];
  glossary_terms: string[];
  risks: string[];
  risk_count: number;
}

// Default threshold for "clean" self-assessment (ADR-0025). risk_count at or
// above this value fails the clean gate. Per-repo override lands in a
// follow-up; one global default is enough for the v1 cut.
export const DEFAULT_SELF_ASSESSMENT_MAX_RISK_COUNT = 3;

export interface SelfAssessmentCleanOptions {
  maxRiskCount?: number;
}

// `clean` = scope in_scope, ac_coverage complete, risk_count below the
// threshold. Any other combination is dirty. T08 uses this to gate
// `auto_approve_spec`.
export function isCleanSelfAssessment(
  sa: RefineSelfAssessment,
  options: SelfAssessmentCleanOptions = {},
): boolean {
  const max =
    options.maxRiskCount ?? DEFAULT_SELF_ASSESSMENT_MAX_RISK_COUNT;
  if (sa.scope !== "in_scope") return false;
  if (sa.ac_coverage !== "complete") return false;
  if (sa.risk_count >= max) return false;
  return true;
}

export const REFINEMENT_DECISIONS = [
  "approve_refinement",
  "request_changes",
  "reject",
] as const;

export type RefinementDecision = (typeof REFINEMENT_DECISIONS)[number];

// The full vocabulary of human-gate decisions the `human_gate` envelope
// accepts. It is the union of REFINEMENT_DECISIONS (the spec gate) and the
// awaiting-human-decision gates (scope-change / ship / iterate / kill).
// `decideTransition` (`lib/orchestrator-decide.ts`, step 9d) maps each
// decision to one of the seven current-scope human-gate transitions (T08–T10,
// T24–T27) based on the routed transition (used by the step 4 routing of
// proposed_state; the state machine has a single route per (from, to) pair,
// so the gate origin is not distinguished).
export const HUMAN_GATE_DECISIONS = [
  // Spec gate (state: spec-awaiting-human).
  "approve_refinement",
  "request_changes",
  "reject",
  // Awaiting-human-decision from T12 (scope-change stop during implement).
  "approve_scope_change",
  "roll_back",
  // Awaiting-human-decision from T20 (verification passes; human decides ship).
  "ship",
  "iterate",
  "kill",
  // Awaiting-human-decision from T23/T29 (env-blocked / merge-blocked):
  // recorded as a free-form rationale; the decision label stays in the
  // union so the Zod schema accepts the same shape across all gates.
  "free_form_decision",
] as const;

export type HumanGateDecision = (typeof HUMAN_GATE_DECISIONS)[number];

// One-line description for every HUMAN_GATE_DECISIONS entry. Consumed by
// `l3sf answer-gate`'s interactive decision menu (ticket 19) — each menu
// row is `<decision> → <target_state>` followed by the description, so
// the human can pick without consulting external docs. Adding a new
// decision requires extending this map AND `DECISION_ROUTES` in
// `lib/engine/verbs/answer-gate.ts`; the menu auto-picks it up via
// `routeFor`'s filter.
export const HUMAN_GATE_DECISION_DESCRIPTIONS: Record<HumanGateDecision, string> = {
  approve_refinement: "approve the spec as written — implementation proceeds",
  request_changes: "ask the spec author for revisions",
  reject: "reject the proposal — close without implementation",
  approve_scope_change: "approve the implementer's scope change and re-spec",
  roll_back: "abandon the implementer's work and restart from scratch",
  ship: "approve verification and merge the change",
  iterate: "ask the implementer to revise and resubmit",
  kill: "abandon the work entirely",
  free_form_decision: "record a free-form human decision (T24 default)",
};

export function isHumanGateDecision(v: unknown): v is HumanGateDecision {
  return (HUMAN_GATE_DECISIONS as readonly unknown[]).includes(v);
}

export interface RefineApproval {
  // `decision` is widened to `HumanGateDecision` (was `RefinementDecision`)
  // because the same `refine_approval` block is shared by the `refine`
  // envelope (which still only emits REFINEMENT_DECISIONS) AND the
  // `human_gate` envelope (which can carry any HUMAN_GATE_DECISIONS value
  // for the four current-scope human gates). The dispatch primitive is opaque
  // to the decision string; the orchestrator's 13-step procedure maps
  // each decision to the matching transition (T08–T10, T24–T27) via the
  // step 9d decision-by-transition table.
  decision: HumanGateDecision;
  spec_version: string;
  acceptance_criteria_version: string;
  rationale: string;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; result: T }
  | { ok: false; issues: ValidationIssue[] };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isString(v: unknown): v is string {
  return typeof v === "string";
}

export function isSpecElement(v: unknown): v is SpecElement {
  return (SPEC_ELEMENTS as readonly unknown[]).includes(v);
}

export function isRefinementDecision(v: unknown): v is RefinementDecision {
  return (REFINEMENT_DECISIONS as readonly unknown[]).includes(v);
}

export function missingSpecElements(
  elements: readonly SpecElement[],
): SpecElement[] {
  return SPEC_ELEMENTS.filter(
    (element) => !(elements as readonly SpecElement[]).includes(element),
  );
}

export function validateRefineAnalysis(
  input: unknown,
): ValidationResult<RefineAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "refine_analysis must be an object" }],
    };
  }

  if (!isNonEmptyString(input["spec_path"])) {
    issues.push({ path: "spec_path", message: "must be a non-empty string" });
  }
  if (!isNonEmptyString(input["spec_version"])) {
    issues.push({
      path: "spec_version",
      message: "must be a non-empty string",
    });
  }
  if (!isNonEmptyString(input["acceptance_criteria_version"])) {
    issues.push({
      path: "acceptance_criteria_version",
      message: "must be a non-empty string",
    });
  }
  if (!Array.isArray(input["elements"])) {
    issues.push({ path: "elements", message: "must be an array" });
  } else if (!input["elements"].every(isSpecElement)) {
    issues.push({
      path: "elements",
      message: `each entry must be one of: ${SPEC_ELEMENTS.join(", ")}`,
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      spec_path: input["spec_path"] as string,
      spec_version: input["spec_version"] as string,
      acceptance_criteria_version: input["acceptance_criteria_version"] as string,
      elements: input["elements"] as SpecElement[],
    },
  };
}

export function validateRefineApproval(
  input: unknown,
): ValidationResult<RefineApproval> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "refine_approval must be an object" }],
    };
  }

  // The full HUMAN_GATE_DECISIONS vocabulary (RefinementDecision is a subset).
  // Existing refine envelopes still validate because REFINEMENT_DECISIONS is
  // a subset of HUMAN_GATE_DECISIONS; the human_gate envelope may carry any
  // of the nine values.
  if (!isHumanGateDecision(input["decision"])) {
    issues.push({
      path: "decision",
      message: `must be one of: ${HUMAN_GATE_DECISIONS.join(", ")}`,
    });
  }
  // spec_version is required for the spec gate (T08–T10) but optional for the
  // awaiting-human-decision gates (T24–T27), where the human answers a
  // ship / iterate / scope-change decision that doesn't reference a spec
  // version. The orchestrator's step 9d enforces non-empty spec_version only
  // for T08–T10.
  if (!isString(input["spec_version"])) {
    issues.push({
      path: "spec_version",
      message: "must be a string (the exact spec version decided on; empty allowed for non-spec gates)",
    });
  }
  // acceptance_criteria_version is required for the spec gate (T08–T10) and
  // optional for the awaiting-human-decision gates (T24–T27); see the
  // spec_version comment above.
  if (!isString(input["acceptance_criteria_version"])) {
    issues.push({
      path: "acceptance_criteria_version",
      message: "must be a string (the exact acceptance-criteria version decided on; empty allowed for non-spec gates)",
    });
  }
  if (!isNonEmptyString(input["rationale"])) {
    issues.push({
      path: "rationale",
      message: "must be a non-empty string",
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      decision: input["decision"] as HumanGateDecision,
      spec_version: input["spec_version"] as string,
      acceptance_criteria_version: input["acceptance_criteria_version"] as string,
      rationale: input["rationale"] as string,
    },
  };
}

export interface BuildRefineAnalysisInput {
  spec_path: string;
  spec_version: string;
  acceptance_criteria_version: string;
  elements?: readonly SpecElement[];
  // ADR-0025: optional self_assessment block. The build helper passes it
  // through unchanged so tests and runtime can construct a complete
  // RefineAnalysis without hand-rolling the object.
  self_assessment?: RefineSelfAssessment;
}

export function buildRefineAnalysis(
  input: BuildRefineAnalysisInput,
): RefineAnalysis {
  return {
    spec_path: input.spec_path,
    spec_version: input.spec_version,
    acceptance_criteria_version: input.acceptance_criteria_version,
    elements: input.elements !== undefined ? [...input.elements] : [...SPEC_ELEMENTS],
    self_assessment: input.self_assessment,
  };
}

export interface BuildRefineApprovalInput {
  decision: HumanGateDecision;
  spec_version: string;
  acceptance_criteria_version: string;
  rationale: string;
}

export function buildRefineApproval(
  input: BuildRefineApprovalInput,
): RefineApproval {
  return {
    decision: input.decision,
    spec_version: input.spec_version,
    acceptance_criteria_version: input.acceptance_criteria_version,
    rationale: input.rationale,
  };
}