// Canonical ticket states. `blocked` is part of the canonical type (the full
// state machine names it). The transitions involving `blocked` (T04, T15, T22,
// T30, T31, T32) were **activated** in `ac63f71` ("chore(phase-2): activate
// T04, T15, T22, T30, T31, T32 transitions") and are legal here and in the
// decision layer (`findLegalTransition`). The per-transition `phase1` flag below
// is currently `true` for every definition, so it does not exclude them; the
// flag name is legacy and carries no filtering effect today. See ADR-0005
// (amended).
export const TICKET_STATES = [
  "needs-triage",
  "needs-info",
  "ready-to-spec",
  "spec-awaiting-human",
  "ready-to-implement",
  "ready-for-ci",
  "ready-for-review",
  "ready-for-verify",
  "awaiting-human-decision",
  "ready-to-merge",
  "done",
  "blocked",
  "wontfix",
] as const;

export type TicketState = (typeof TICKET_STATES)[number];

export const TERMINAL_STATES: readonly TicketState[] = ["done", "wontfix"];

export const ACTIVE_STATES: readonly TicketState[] = [
  "needs-triage",
  "needs-info",
  "ready-to-spec",
  "spec-awaiting-human",
  "ready-to-implement",
  "ready-for-ci",
  "ready-for-review",
  "ready-for-verify",
  "awaiting-human-decision",
  "ready-to-merge",
];

export const PHASE_1_STATES: readonly TicketState[] = [
  "needs-triage",
  "needs-info",
  "ready-to-spec",
  "spec-awaiting-human",
  "ready-to-implement",
  "ready-for-ci",
  "ready-for-review",
  "ready-for-verify",
  "awaiting-human-decision",
  "ready-to-merge",
  "done",
  "wontfix",
];

export type TransitionId =
  | "T01"
  | "T02"
  | "T03"
  | "T04"
  | "T05"
  | "T06"
  | "T07"
  | "T08"
  | "T09"
  | "T10"
  | "T11"
  | "T12"
  | "T13"
  | "T14"
  | "T15"
  | "T16"
  | "T17"
  | "T18"
  | "T19"
  | "T20"
  | "T21"
  | "T22"
  | "T23"
  | "T24"
  | "T25"
  | "T26"
  | "T27"
  | "T28"
  | "T29"
  | "T30"
  | "T31"
  | "T32";

export type ActorRole =
  | "TriageAgent"
  | "Orchestrator"
  | "TicketRefinementAgent"
  | "HumanApprover"
  | "ImplementationAgent"
  | "CISystem"
  | "CodeReviewAgent"
  | "VerificationAgent"
  | "MergeAgent"
  | "SystemOrMaintainer"
  | "BlockerOwner";

export interface TransitionDefinition {
  id: TransitionId;
  from: TicketState;
  to: TicketState;
  trigger: string;
  guard: string;
  owner: ActorRole;
  // Legacy admission flag. Originally intended to mark the transitions Phase 1
  // admits (and to exclude the `blocked` family), but after `ac63f71` every
  // definition is `phase1: true`, so `phase1Only` filters nothing. Retained to
  // avoid a cross-module type change; treat it as always-true.
  phase1: boolean;
}

export const TRANSITIONS: readonly TransitionDefinition[] = [
  {
    id: "T01",
    from: "needs-triage",
    to: "needs-info",
    trigger: "Missing information identified",
    guard: "Essential context is absent",
    owner: "TriageAgent",
    phase1: true,
  },
  {
    id: "T02",
    from: "needs-triage",
    to: "ready-to-spec",
    trigger: "Item accepted for specification",
    guard: "Request is valid, understood, and in scope",
    owner: "TriageAgent",
    phase1: true,
  },
  {
    id: "T03",
    from: "needs-triage",
    to: "wontfix",
    trigger: "Item rejected",
    guard: "Request is a duplicate, invalid, or out of scope",
    owner: "Orchestrator",
    phase1: true,
  },
  {
    id: "T04",
    from: "needs-triage",
    to: "blocked",
    trigger: "External blocker identified",
    guard: "Progress depends on an external condition",
    owner: "Orchestrator",
    phase1: true,
  },
  {
    id: "T05",
    from: "needs-info",
    to: "needs-triage",
    trigger: "Required information received",
    guard: "Information is sufficient to reassess the request",
    owner: "Orchestrator",
    phase1: true,
  },
  {
    id: "T06",
    from: "ready-to-spec",
    to: "spec-awaiting-human",
    trigger: "Specification session completed",
    guard:
      "Durable specification, testable acceptance criteria, and applicable ADRs are documented",
    owner: "TicketRefinementAgent",
    phase1: true,
  },
  {
    id: "T07",
    from: "ready-to-spec",
    to: "needs-info",
    trigger: "More context required",
    guard: "Specification cannot be completed safely",
    owner: "TicketRefinementAgent",
    phase1: true,
  },
  {
    id: "T08",
    from: "spec-awaiting-human",
    to: "ready-to-implement",
    trigger: "Refinement approved",
    guard:
      "Explicit human approval references the exact specification version and evidence",
    owner: "HumanApprover",
    phase1: true,
  },
  {
    id: "T09",
    from: "spec-awaiting-human",
    to: "ready-to-spec",
    trigger: "Changes requested",
    guard: "Specification is incomplete, ambiguous, or incorrect",
    owner: "HumanApprover",
    phase1: true,
  },
  {
    id: "T10",
    from: "spec-awaiting-human",
    to: "wontfix",
    trigger: "Proposal rejected",
    guard: "Authorized human rejection is recorded with rationale",
    owner: "HumanApprover",
    phase1: true,
  },
  {
    id: "T11",
    from: "ready-to-implement",
    to: "ready-for-ci",
    trigger: "Implementation committed",
    guard:
      "Approved specification is available and required implementation changes are committed",
    owner: "ImplementationAgent",
    phase1: true,
  },
  {
    id: "T12",
    from: "ready-to-implement",
    to: "awaiting-human-decision",
    trigger: "Human decision required",
    guard:
      "Agent cannot proceed safely because of ambiguity, risk, scope, or unresolved conflict",
    owner: "ImplementationAgent",
    phase1: true,
  },
  {
    id: "T13",
    from: "ready-for-ci",
    to: "ready-for-review",
    trigger: "Automated validation passes",
    guard:
      "Required build, static checks, automated tests, and configured policy checks succeed for the current commit",
    owner: "CISystem",
    phase1: true,
  },
  {
    id: "T14",
    from: "ready-for-ci",
    to: "ready-to-implement",
    trigger: "Code or test validation fails",
    guard: "A reproducible implementation or test failure is identified",
    owner: "CISystem",
    phase1: true,
  },
  {
    id: "T15",
    from: "ready-for-ci",
    to: "blocked",
    trigger: "Validation cannot run",
    guard:
      "Infrastructure, environment, dependency, or CI service failure prevents validation",
    owner: "CISystem",
    phase1: true,
  },
  {
    id: "T16",
    from: "ready-for-ci",
    to: "awaiting-human-decision",
    trigger: "Security or compliance issue detected",
    guard:
      "A security, privacy, data-loss, migration, or compliance concern requires human judgment. " +
      "Phase 1 also routes inline-CI infrastructure/policy failures here (dependency, " +
      "flaky/indeterminate, and infrastructure classifications) as the substitute for the " +
      "`blocked` transitions (T15/T22/T30, ADR-0005): the failure cannot be fixed by " +
      "an in-scope implementation pass, so a human decides.",
    owner: "CISystem",
    phase1: true,
  },
  {
    id: "T17",
    from: "ready-for-review",
    to: "ready-to-implement",
    trigger: "Review requests changes",
    guard: "One or more blocking review findings require implementation changes",
    owner: "CodeReviewAgent",
    phase1: true,
  },
  {
    id: "T18",
    from: "ready-for-review",
    to: "ready-for-verify",
    trigger: "Review approved",
    guard:
      "The implementation satisfies review standards, scope requirements, and applicable ADRs; no blocking findings remain",
    owner: "CodeReviewAgent",
    phase1: true,
  },
  {
    id: "T19",
    from: "ready-for-review",
    to: "awaiting-human-decision",
    trigger: "Human decision required",
    guard:
      "Review exposes a scope, risk, security, compliance, or design decision requiring human judgment",
    owner: "CodeReviewAgent",
    phase1: true,
  },
  {
    id: "T20",
    from: "ready-for-verify",
    to: "awaiting-human-decision",
    trigger: "Behavioral verification passes",
    guard:
      "Acceptance criteria are satisfied and reproducible verification evidence is recorded for the current commit",
    owner: "VerificationAgent",
    phase1: true,
  },
  {
    id: "T21",
    from: "ready-for-verify",
    to: "ready-to-implement",
    trigger: "Behavioral verification fails",
    guard: "One or more acceptance criteria are not satisfied",
    owner: "VerificationAgent",
    phase1: true,
  },
  {
    id: "T22",
    from: "ready-for-verify",
    to: "blocked",
    trigger: "Verification cannot run",
    guard:
      "Infrastructure, environment, dependency, or test-service failure prevents verification",
    owner: "VerificationAgent",
    phase1: true,
  },
  {
    id: "T23",
    from: "ready-for-verify",
    to: "awaiting-human-decision",
    trigger: "Human decision required",
    guard:
      "Verification reveals a security, privacy, compliance, migration, data-loss, scope, or product decision. " +
      "Phase 1 also routes verification environment failures here (a not_run/blocked criterion with no failed " +
      "criterion) as the substitute for the T22 `blocked` transition (ADR-0005): the failure cannot be " +
      "fixed by an in-scope implementation pass, so a human decides.",
    owner: "VerificationAgent",
    phase1: true,
  },
  {
    id: "T24",
    from: "awaiting-human-decision",
    to: "ready-to-implement",
    trigger: "Human requests implementation changes",
    guard: "The decision identifies additional work within the approved scope",
    owner: "HumanApprover",
    phase1: true,
  },
  {
    id: "T25",
    from: "awaiting-human-decision",
    to: "ready-to-spec",
    trigger: "Scope change identified",
    guard:
      "Requested changes exceed the approved scope or alter approved acceptance criteria",
    owner: "HumanApprover",
    phase1: true,
  },
  {
    id: "T26",
    from: "awaiting-human-decision",
    to: "ready-to-merge",
    trigger: "Human approves merge",
    guard:
      "Review and verification evidence are complete, current, and associated with the approved commit; explicit merge approval is recorded",
    owner: "HumanApprover",
    phase1: true,
  },
  {
    id: "T27",
    from: "awaiting-human-decision",
    to: "wontfix",
    trigger: "Human decides not to proceed",
    guard: "Authorized rejection or cancellation decision is recorded",
    owner: "HumanApprover",
    phase1: true,
  },
  {
    id: "T28",
    from: "ready-to-merge",
    to: "done",
    trigger: "Merge succeeds",
    guard:
      "Target branch is valid, merge checks pass, and the approved commit is merged using the approved merge strategy",
    owner: "MergeAgent",
    phase1: true,
  },
  {
    id: "T29",
    from: "ready-to-merge",
    to: "awaiting-human-decision",
    trigger: "Merge conflict or merge-check failure",
    guard:
      "The change cannot be merged automatically or a required merge check fails",
    owner: "MergeAgent",
    phase1: true,
  },
  {
    id: "T30",
    from: "ready-to-merge",
    to: "blocked",
    trigger: "Merge environment failure",
    guard: "Merge cannot proceed because of external infrastructure or dependency failure",
    owner: "MergeAgent",
    phase1: true,
  },
];

export function isTicketState(value: string): value is TicketState {
  return (TICKET_STATES as readonly string[]).includes(value);
}

export function isTerminalState(state: TicketState): boolean {
  return (TERMINAL_STATES as readonly TicketState[]).includes(state);
}

export function isActiveState(state: TicketState): boolean {
  return (ACTIVE_STATES as readonly TicketState[]).includes(state);
}

// Indexes built once from `TRANSITIONS` so the lookup helpers below are O(1)
// instead of O(n) array scans. `TRANSITIONS` stays the canonical source and
// the exported array is unchanged; these caches only mirror it.
const TRANSITIONS_BY_ID = new Map<TransitionId, TransitionDefinition>(
  TRANSITIONS.map((t) => [t.id, t]),
);

const TRANSITIONS_BY_FROM_TO = new Map<string, TransitionDefinition>(
  TRANSITIONS.map((t) => [`${t.from}\u0000${t.to}`, t]),
);

const TRANSITIONS_BY_FROM = new Map<TicketState, readonly TransitionDefinition[]>();
const TRANSITIONS_BY_FROM_PHASE1 = new Map<TicketState, readonly TransitionDefinition[]>();
for (const t of TRANSITIONS) {
  const all = TRANSITIONS_BY_FROM.get(t.from) ?? [];
  TRANSITIONS_BY_FROM.set(t.from, [...all, t]);
  if (t.phase1) {
    const phase1 = TRANSITIONS_BY_FROM_PHASE1.get(t.from) ?? [];
    TRANSITIONS_BY_FROM_PHASE1.set(t.from, [...phase1, t]);
  }
}

export function findTransitionById(
  id: TransitionId,
): TransitionDefinition | null {
  // T31 and T32 are synthetic transitions (T31 = "any active -> blocked",
  // T32 = "blocked -> any active"). They don't live in the TRANSITIONS array
  // because they cover multiple from/to pairs. Return a canonical definition
  // when queried by ID so callers that look up by ID still resolve.
  //
  // The `from`/`to` literals below are representative pairings — the real
  // from/to values are determined at runtime by `findTransitionByFromTo`,
  // which returns a properly typed `TransitionDefinition`. The ID-only lookup
  // path here is for callers that want metadata (trigger/guard/owner) without
  // knowing the exact states, so the representative literals just need to be
  // valid `TicketState` values.
  if (id === "T31") {
    return {
      id: "T31",
      from: "needs-triage",
      to: "blocked",
      trigger: "External blocker identified",
      guard: "Progress depends on an external condition",
      owner: "BlockerOwner",
      phase1: true,
    };
  }
  if (id === "T32") {
    return {
      id: "T32",
      from: "blocked",
      to: "needs-triage",
      trigger: "Blocker resolved",
      guard: "The external condition is satisfied and the prior active state can resume",
      owner: "BlockerOwner",
      phase1: true,
    };
  }
  return TRANSITIONS_BY_ID.get(id) ?? null;
}

export function findTransitionByFromTo(
  from: TicketState,
  to: TicketState,
): TransitionDefinition | null {
  const candidate = TRANSITIONS_BY_FROM_TO.get(`${from}\u0000${to}`);
  if (candidate !== undefined) return candidate;

  // T31: any active state -> blocked (when no specific transition exists)
  if (to === "blocked" && isActiveState(from)) {
    return {
      id: "T31",
      from,
      to: "blocked",
      trigger: "External blocker identified",
      guard: "Progress depends on an external condition",
      owner: "BlockerOwner",
      phase1: true,
    } as TransitionDefinition;
  }

  // T32: blocked -> any active state (when no specific transition exists)
  if (from === "blocked" && isActiveState(to)) {
    return {
      id: "T32",
      from: "blocked",
      to,
      trigger: "Blocker resolved",
      guard: "The external condition is satisfied and the prior active state can resume",
      owner: "BlockerOwner",
      phase1: true,
    } as TransitionDefinition;
  }

  return null;
}

export function findLegalTransition(
  from: TicketState,
  to: TicketState,
  phase1Only: boolean = true,
): TransitionDefinition | null {
  const candidate = findTransitionByFromTo(from, to);
  if (candidate === null) return null;
  if (phase1Only && !candidate.phase1) return null;
  return candidate;
}

export function legalTransitionsFrom(
  state: TicketState,
  phase1Only: boolean = true,
): readonly TransitionDefinition[] {
  const base = phase1Only
    ? (TRANSITIONS_BY_FROM_PHASE1.get(state) ?? [])
    : (TRANSITIONS_BY_FROM.get(state) ?? []);

  // T31: active states can also transition to blocked (when no specific transition exists)
  if (isActiveState(state) && state !== "blocked") {
    const toBlocked = findTransitionByFromTo(state, "blocked");
    if (toBlocked !== null && !base.some((t) => t.id === toBlocked.id)) {
      return [...base, toBlocked];
    }
  }

  // T32: blocked can transition back to any active state
  if (state === "blocked") {
    const activeTargets = ACTIVE_STATES.filter(
      (s) => findTransitionByFromTo("blocked", s) !== null,
    );
    // Build the appended list immutably rather than mutating `base`, which is
    // typed as `readonly TransitionDefinition[]`.
    const additions: TransitionDefinition[] = [];
    for (const target of activeTargets) {
      const t32 = findTransitionByFromTo("blocked", target);
      if (t32 !== null && !base.some((t) => t.id === t32.id)) {
        // Phase 1 filter: T32 is phase1, so it's included
        additions.push(t32);
      }
    }
    if (additions.length > 0) {
      return [...base, ...additions];
    }
  }

  return base;
}

// The role (Sub-agent or human gate) the dispatch verb resolves from a
// ticket's current state. The mapping is canonical — every verb that needs
// to decide which worker (or which human-gate answer) is pending reuses this
// lookup, so adding a new dispatchable role ships in exactly one place.
// Returns `null` when the state has no dispatchable role (a human-gate state,
// a terminal state, or `needs-info`/`wontfix` — handled by non-dispatch
// verbs). Callers surface a `not dispatchable` refusal when they see `null`.
export function roleForState(state: TicketState): string | null {
  switch (state) {
    case "needs-triage":
      return "triage";
    case "ready-to-spec":
      return "refine";
    case "ready-to-implement":
      return "implement";
    case "ready-for-ci":
      return "ci";
    case "ready-for-review":
      return "review";
    case "ready-for-verify":
      return "verify";
    case "ready-to-merge":
      return "merge";
    case "blocked":
      // A blocked ticket waits for a BlockerOwner to resolve the blocker and
      // trigger T32. No dispatchable agent runs while blocked.
      return null;
    default:
      return null;
  }
}