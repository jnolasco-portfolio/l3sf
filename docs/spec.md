# Local LLM Software Factory Specification

> **Post-inversion, post-LangGraph, post-carrier.** The L3SF Engine (`l3sf` CLI at `bin/l3sf.ts`
> + `lib/`) owns the canonical state machine and the audit log. ADR-0007 records
> the TypeScript workflow engine; ADR-0008 records the dispatch envelope;
> ADR-0011 superseded the opencode-as-CLI-worker carrier in favour of an
> in-process LangGraph subgraph dispatch; ADR-0012 superseded text-envelope
> extraction in favour of a typed envelope; ADR-0030 then superseded the
> in-process LangGraph role loop: every model-loop role now runs on the
> **opencode carrier**, and the envelope is a tool input the role submits
> through the MCP bridge rather than text the Engine parses at the end of a
> turn. The engine-inversion
> spec is preserved at `.scratch/engine-inversion/spec.md` for historical reference
> (the work it drove is recorded in the 7 closed issues under `.scratch/engine-inversion/issues/`
> and the ADRs above). This document is authoritative for the Human-in-the-Loop
> Workflow, the Canonical State Machine + transition table, the audit-log
> contract, and the artifact/evidence rules. The "Role" and "Orchestrator
> Decision Procedure" sections describe the Engine — the procedure the opencode
> Orchestrator prompt once played is now a pure function in `lib/orchestrator-decide.ts`.

This document is the **authoritative specification** for the Local LLM Software Factory (L3SF). It supersedes the prior `spec-draft.md` at the repo root (reconciled per ticket 06; the prior draft is preserved at `.scratch/conversational/spec-draft.md` for historical reference). Per-ticket implementation details live in `agents/`, `lib/`, `skills/`, and `tests/`; per-decision rationale lives in `docs/adr/`. This document states what L3SF is, not why each decision was made — for rationale, follow the cross-references.

**Versioning:** changes to this document are themselves recorded as ADR candidates in `docs/adr/`. Scope boundaries are marked inline.

---

# Role

The L3SF Engine — the `l3sf` CLI (`bin/l3sf.ts` + `lib/`) — is the component
authorized to change the canonical ticket state, acting under the audit actor
`l3sf-orchestrator` (ADR-0007).

Until the engine-inverted cut-over (ticket 06), this Role was played by an
opencode primary agent prompt (retired to `agents/l3sf-orchestrator.md`).
The Engine executes the same procedure in TypeScript (`lib/orchestrator-decide.ts`).
The system-actor sections below name the conceptual roles; each role is shipped
as a Worker (a role card at `agents/l3sf-<role>.md`, whose instructions live in
the bundled prompt `lib/engine/langgraph/prompts/l3sf-<role>.md`), dispatched by
the Engine through the Dispatch Primitive — `runAgent({ role, ... })` in
`lib/engine/dispatch.ts`, which routes the role to the opencode carrier
(`lib/engine/opencode-carrier.ts`) and reads a typed Dispatch Envelope the role
submitted through the MCP bridge (ADR-0008 / ADR-0012 / ADR-0030). The
deterministic roles (CI, Merge) run as LangGraph subgraphs with no model loop.
Workers perform work, produce evidence, and propose transitions; humans make
consequential decisions at defined control points.

## Available agents and system actors

### Triage Agent

Analyzes incoming requests, classifies them, estimates urgency and impact, detects duplicates, identifies the appropriate work type, and routes or prioritizes the request.

### Ticket Refinement Agent

Takes a selected ticket, its acceptance criteria, and relevant architecture decision records (ADRs), then produces an implementation-ready specification. It clarifies requirements, identifies edge cases and dependencies, and ensures that acceptance criteria are specific and testable.

### Implementation Agent

Takes an implementation-ready ticket and produces the required code, tests, configuration, database changes, and documentation in accordance with the approved specification, acceptance criteria, and ADRs.

### Code Review Agent

Reviews the implementation and its diff for correctness, maintainability, security, scope, design quality, test quality, and compliance with the ADRs. It produces review findings and either approves the change or requests revisions.

### Verification Agent

Builds the implementation, runs required automated checks and tests, validates the acceptance criteria, and produces reproducible proof artifacts for human review.

### Merge Agent

Merges an approved ticket branch into the target branch after validating that all required automated checks, code review, behavioral verification, and human approval gates have passed. It records the merge result and reports conflicts or failed checks.

### Human Approver

Provides explicit decisions at the refinement gate, merge gate, and other human-decision points. A human decision must include the actor, timestamp, decision, rationale, and evidence references.

### CI System

Builds the implementation and runs required static checks, automated tests, security checks, and other configured validation. The CI System may propose transitions but may not change the canonical ticket state.

**Current-scope note (reconciled per ticket 06 row 2; updated for the engine-inverted cut-over, ADR-0011 and ADR-0030):** L3SF does not ship the CI System as a peer Worker entry above; per ADR-0005, CI runs inline through the Engine at the `ready-for-ci` gate. The `l3sf` Engine routes the ticket to the `ci` role (`roleForState`); the `ci` subgraph (`lib/engine/langgraph/subgraphs/ci.ts`) executes the deterministic inline recipe — whose steps `lib/ci-runner.ts` pins and `lib/ci-classification.ts` classifies — against the T11 implementation commit, and returns a `ci_analysis` envelope routing T13 (pass) / T14 (retry) / T16 (human decision). The `ci` role's audit actor is `l3sf-orchestrator` (an engine-shell concern; ADR-0008). The CI System is the one Worker the carrier does not host: it has no model loop, so it stays a subgraph. External CI integration is deferred scope. The CI System described above is the conceptual actor; in current scope the Engine is its carrier.

---

# Human-in-the-Loop Workflow

The factory operates autonomously between defined human control points.

Human involvement is required for:

1. Refinement approval
2. Merge approval
3. Security, privacy, data-loss, migration, compliance, or high-risk design decisions
4. Scope changes after refinement approval
5. Exceptions that cannot be resolved by an existing automated rule
6. Merge conflicts or merge-check failures that require judgment

The key principle is:

> Agents produce evidence and recommendations; humans make consequential decisions.

A human approval applies only to the exact specification version, implementation commit, and evidence references identified in that approval. Any material change invalidates the affected approval and may require the workflow to return to an earlier state.

---

# Canonical Agentic Software Factory Workflow

```text
Triage Agent
  → Ticket Refinement Agent
  → Human Refinement Approval
  → Implementation Agent
  → CI System
  → Code Review Agent
  → Verification Agent
  → Human Merge Approval
  → Merge Agent
```

The corresponding lifecycle states are:

```text
needs-triage
  → ready-to-spec
  → spec-awaiting-human
  → ready-to-implement
  → ready-for-ci
  → ready-for-review
  → ready-for-verify
  → awaiting-human-decision
  → ready-to-merge
  → done
```

**Current-scope note (reconciled per ticket 06 row 5):** The full canonical vocabulary includes two additional states not on this happy path: `needs-info` (a conditional side-trip from `needs-triage` and `ready-to-spec`) and `wontfix` (a terminal exit), plus `blocked` (activated in `ac63f71`; see the ADR-0005 amendment). See §"Canonical State Machine" below for the complete list.

The `awaiting-human-decision` state is used for merge approval and for other decisions that cannot safely be made by an agent.

---

# Canonical Ticket State Workflow

## Main path

```text
needs-triage
  → needs-info
  → ready-to-spec
  → spec-awaiting-human
  → ready-to-implement
  → ready-for-ci
  → ready-for-review
  → ready-for-verify
  → awaiting-human-decision
  → ready-to-merge
  → done
```

The `needs-info` state is conditional and is used only when required context is missing.

The `awaiting-human-decision` state is conditional and is used when explicit human judgment is required, including merge approval.

## Exception paths

```text
needs-triage → needs-info
any active state → blocked
any active state → wontfix
any active state → awaiting-human-decision
```

The last transition is permitted only when the reason requires human judgment, such as a security concern, scope decision, unresolved design conflict, or merge conflict.

**Current-scope note (reconciled per ticket 06 row 7):** `blocked` and the transitions that produce it (T04, T15, T22, T30) were activated in `ac63f71` (see the ADR-0005 amendment): the state-machine definitions are legal and `findLegalTransition` admits them. Current scope still substitutes `awaiting-human-decision` (T16, T23, T29) for the blocked-adjacent failure modes — an infrastructure / environment / dependency failure during CI, verification, or merge asks a human rather than entering `blocked` — because no Sub-agent proposes `blocked`; the state is reachable through the API but not through a current-scope role.

The lifecycle below is a human-readable summary. The formal state names and transitions in the state machine are the source of truth.

---

# Canonical State Machine

**State Machine:** Local LLM Software Factory (L3SF)
**Work item:** User story, feature, change request, or defect
**Version:** 0.5
**Process owner:** Software Factory / Engineering Operations

## States

1. `needs-triage` — The item has been created but not yet assessed.
2. `needs-info` — Work is paused because required context is missing.
3. `ready-to-spec` — The item is valid, understood, and routed to specification.
4. `spec-awaiting-human` — A durable specification exists and is awaiting explicit human refinement approval.
5. `ready-to-implement` — The specification is approved and implementation may begin or resume.
6. `ready-for-ci` — Code is committed and requires automated validation.
7. `ready-for-review` — Required automated validation has passed and code review may begin.
8. `ready-for-verify` — Code review has been approved and behavioral verification is required.
9. `awaiting-human-decision` — Human action is required to approve, reject, clarify, resolve a risk, or authorize the next step.
10. `ready-to-merge` — Required verification has passed and explicit human merge approval has been recorded. The Merge Agent may merge the approved implementation.
11. `done` — The change has been successfully merged and all closure requirements are satisfied.
12. `blocked` — Progress cannot continue because of an external dependency, infrastructure failure, or policy issue. **(activated in `ac63f71`; see the ADR-0005 amendment)**
13. `wontfix` — The item is intentionally not being pursued.

## Active states

The following states are active working states:

```text
needs-triage
needs-info
ready-to-spec
spec-awaiting-human
ready-to-implement
ready-for-ci
ready-for-review
ready-for-verify
awaiting-human-decision
ready-to-merge
```

The following states are not active working states:

```text
blocked
wontfix
done
```

Terminal states are `done` and `wontfix`. The `blocked` state is resumable but is not an active working state.

---

# Legal Transitions

| ID | From State | Event / Trigger | Guard / Condition | To State | Action / Owner | Scope |
| --- | --- | --- | --- | --- | --- | --- |
| T01 | `needs-triage` | Missing information identified | Essential context is absent | `needs-info` | Triage Agent | current scope |
| T02 | `needs-triage` | Item accepted for specification | Request is valid, understood, and in scope | `ready-to-spec` | Triage Agent | current scope |
| T03 | `needs-triage` | Item rejected | Request is a duplicate, invalid, or out of scope | `wontfix` | Triage Agent proposes; Orchestrator records | current scope |
| T04 | `needs-triage` | External blocker identified | Progress depends on an external condition | `blocked` | Orchestrator after Maintainer recommendation | current scope |
| T05 | `needs-info` | Required information received | Information is sufficient to reassess the request | `needs-triage` | Orchestrator | current scope |
| T06 | `ready-to-spec` | Specification session completed | Durable specification, testable acceptance criteria, and applicable ADRs are documented | `spec-awaiting-human` | Ticket Refinement Agent proposes; Orchestrator records | current scope (fast-forward via `l3sf-spec-probe` on durable spec — local: `probeLocalSpec`; GH: `probeGhPrA` + `buildGhProbeEnvelope`) |
| T07 | `ready-to-spec` | More context required | Specification cannot be completed safely | `needs-info` | Ticket Refinement Agent proposes; Orchestrator records | current scope (reachable only when no durable, iter-matched `.scratch/<feature>/spec.md` exists — see note) |
| T08 | `spec-awaiting-human` | Refinement approved | Explicit human approval references the exact specification version and evidence | `ready-to-implement` | Human Approver proposes; Orchestrator records | current scope |
| T09 | `spec-awaiting-human` | Changes requested | Specification is incomplete, ambiguous, or incorrect | `ready-to-spec` | Human Approver proposes; Orchestrator records | current scope |
| T10 | `spec-awaiting-human` | Proposal rejected | Authorized human rejection is recorded with rationale | `wontfix` | Human Approver proposes; Orchestrator records | current scope |
| T11 | `ready-to-implement` | Implementation committed | Approved specification is available and required implementation changes are committed | `ready-for-ci` | Implementation Agent proposes; Orchestrator records | current scope |
| T12 | `ready-to-implement` | Human decision required | Agent cannot proceed safely because of ambiguity, risk, scope, or unresolved conflict | `awaiting-human-decision` | Implementation Agent proposes; Orchestrator records | current scope |
| T13 | `ready-for-ci` | Automated validation passes | Required build, static checks, automated tests, and configured policy checks succeed for the current commit | `ready-for-review` | CI System proposes; Orchestrator records | current scope |
| T14 | `ready-for-ci` | Code or test validation fails | A reproducible implementation or test failure is identified | `ready-to-implement` | CI System proposes; Orchestrator records | current scope |
| T15 | `ready-for-ci` | Validation cannot run | Infrastructure, environment, dependency, or CI service failure prevents validation | `blocked` | CI System proposes; Orchestrator records | current scope |
| T16 | `ready-for-ci` | Security or compliance issue detected | A security, privacy, data-loss, migration, or compliance concern requires human judgment | `awaiting-human-decision` | CI System proposes; Orchestrator records | current scope |
| T17 | `ready-for-review` | Review requests changes | One or more blocking review findings require implementation changes | `ready-to-implement` | Code Review Agent proposes; Orchestrator records | current scope |
| T18 | `ready-for-review` | Review approved | The implementation satisfies review standards, scope requirements, and applicable ADRs; no blocking findings remain | `ready-for-verify` | Code Review Agent proposes; Orchestrator records | current scope |
| T19 | `ready-for-review` | Human decision required | Review exposes a scope, risk, security, compliance, or design decision requiring human judgment | `awaiting-human-decision` | Code Review Agent proposes; Orchestrator records | current scope |
| T20 | `ready-for-verify` | Behavioral verification passes | Acceptance criteria are satisfied and reproducible verification evidence is recorded for the current commit | `awaiting-human-decision` | Verification Agent proposes; Orchestrator records | current scope |
| T21 | `ready-for-verify` | Behavioral verification fails | One or more acceptance criteria are not satisfied | `ready-to-implement` | Verification Agent proposes; Orchestrator records | current scope |
| T22 | `ready-for-verify` | Verification cannot run | Infrastructure, environment, dependency, or test-service failure prevents verification | `blocked` | Verification Agent proposes; Orchestrator records | current scope |
| T23 | `ready-for-verify` | Verification environment failure | `verification_analysis.result: "blocked"` — an environment or dependency failure prevents verifying the criteria (current-scope substitute for the T22 `blocked` state) | `awaiting-human-decision` | Verification Agent proposes; Orchestrator records | current scope |
| T24 | `awaiting-human-decision` | Human requests implementation changes | The decision identifies additional work within the approved scope | `ready-to-implement` | Human Approver proposes; Orchestrator records | current scope |
| T25 | `awaiting-human-decision` | Scope change identified | Requested changes exceed the approved scope or alter approved acceptance criteria | `ready-to-spec` | Human Approver proposes; Orchestrator records | current scope |
| T26 | `awaiting-human-decision` | Human approves merge | Review and verification evidence are complete, current, and associated with the approved commit; explicit merge approval is recorded | `ready-to-merge` | Human Approver proposes; Orchestrator records | current scope |
| T27 | `awaiting-human-decision` | Human decides not to proceed | Authorized rejection or cancellation decision is recorded | `wontfix` | Human Approver proposes; Orchestrator records | current scope |
| T28 | `ready-to-merge` | Merge succeeds | Target branch is valid, merge checks pass, and the approved commit is merged using the approved merge strategy | `done` | Merge Agent proposes; Orchestrator records | current scope |
| T29 | `ready-to-merge` | Merge conflict or merge-check failure | The change cannot be merged automatically or a required merge check fails | `awaiting-human-decision` | Merge Agent proposes; Orchestrator records | current scope |
| T30 | `ready-to-merge` | Merge environment failure | Merge cannot proceed because of external infrastructure or dependency failure | `blocked` | Merge Agent proposes; Orchestrator records | current scope |
| T31 | Any active state | Blocking condition appears | Work cannot safely continue because of an external dependency or policy issue | `blocked` | System or Maintainer proposes; Orchestrator records | current scope |
| T32 | `blocked` | Blocker resolved | The recorded blocker is resolved and a valid persisted resume state exists | Persisted pre-block state | Blocker Owner proposes; Orchestrator records | current scope |

**T20 vs T23 routing note (reconciled per QA E2E 2026-09-26).** Both T20 and T23 map `ready-for-verify → awaiting-human-decision`. The from-to lookup returns T20 first; the engine resolves the correct ID from `verification_analysis.result`: `passed` → T20, `blocked` → T23. A `failed` result routes T21 (back to `ready-to-implement`). The `status` field on the envelope also matters: T20 requires `succeeded`, T21 requires `failed`, T23 requires `human_decision_required`.

**T06 vs T07 routing note (reconciled per QA E2E 2026-10-13, ADR-0020).** T07 (refine returns `needs-info`) is reachable **only when no durable, iter-matched `.scratch/<feature>/spec.md` exists** — i.e. when the spec-probe returns `absent` (no spec file, unparseable frontmatter, a missing template section, or a stale `iter`), so the Refine Sub-agent actually runs and can propose `needs-info`. For a feature that already has a durable spec at the dispatch's current `iter`, the ADR-0020 fast-forward applies T06 directly with a `l3sf-spec-probe` envelope and **skips the Sub-agent**, so T07 cannot fire there. The QA sweep must therefore exercise the T07 triggers on a spec-less feature. This closes the divergence between ADR-0020's fast-forward and the QA matrix's T07 rows (see `.scratch/qa-e2e-2026-10-13-bugs/issues/03-spec-probe-preempts-t07.md`).

**Scope column.** Every one of the 32 transitions is current scope. `lib/state-machine.ts` carries 30 of them in the `TRANSITIONS` array, with the per-transition `scope` flag set to `true` for every definition, so the flag excludes nothing today; T31 and T32 are synthetic (any-active → `blocked`, `blocked` → any-active) and are generated inside `findLegalTransition` rather than in the array. The flag is retained so a deferred transition can be marked without a table edit (ADR-0029 §1). The `blocked` family (T04, T15, T22, T30, T31, T32) was activated in `ac63f71` and is legal in `findLegalTransition`; no current-scope Sub-agent proposes `blocked`, so the state is reachable through the API but not through a role.

The Orchestrator must reject any transition that:

- Does not match the current canonical state
- Lacks a valid transition ID
- Lacks a reason
- Lacks required evidence
- Attempts to bypass a human gate
- References stale or superseded artifacts
- Attempts to modify a terminal item without an explicit reopen transition

---

# Blocked-State Persistence

> **Current scope (reconciled per ticket 06 row 10; activated per `ac63f71`):** the `blocked` state and the transitions that produce it (T04, T15, T22, T30, T31, T32) **were activated** in `ac63f71` ("chore(phase-2): activate T04, T15, T22, T30, T31, T32 transitions"). The transition table and `lib/state-machine.ts` admit them, so the engine no longer refuses a transition to or from `blocked`.
>
> The persistence contract below is **partially implemented**. The ticket file carries three of the fields — `Prior-State`, `Blocked-Reason`, `Blocked-At` (`lib/ticket-frontmatter.ts`), and the frontmatter validator refuses a ticket whose `Status: blocked` has no `Prior-State`. The remaining fields (`blocker_id`, `blocker_type`, `blocker_owner`, `expected_resolution`) have no representation at all, and the decision layer does not yet populate the three it has when a transition enters `blocked`. The YAML below is therefore the target shape, not a description of what is written today.

When an item enters `blocked`, the Orchestrator must persist (target shape — see the note above for what ships today):

```yaml
blocked_context:
  blocked_from_state: <active-state>     # `Prior-State:` in the ticket file
  blocker_id: string                      # not implemented
  blocker_type: dependency | infrastructure | environment | policy | external-approval   # not implemented
  blocker_reason: string                 # `Blocked-Reason:` in the ticket file
  blocker_owner: string                  # not implemented
  detected_at: timestamp                 # `Blocked-At:` in the ticket file
  expected_resolution: string | null     # not implemented
  resume_state: <active-state>           # `Prior-State:` in the ticket file
```

`resume_state` must equal the state immediately preceding the transition to `blocked`.

A blocked item may resume only when:

1. The blocker is explicitly marked resolved.
2. The resolution evidence is recorded.
3. The persisted resume state remains valid.
4. Any expired approvals or stale evidence are revalidated.

---

# Agent Execution Contract

Every agent invocation must produce a structured result.

```yaml
envelope:                          # the role's Dispatch Envelope (ADR-0008)
  operation_id: string
  ticket_id: string
  agent: string
  status: succeeded | needs_info | blocked | failed | human_decision_required
  proposed_state: string | null
  current_state_observed: string
  reason: string
  output_artifacts:
    - artifact_id: string
      type: specification | acceptance-criteria | diff | commit | test-report | build-log | review | approval | verification | merge-record
      uri: string
      content_sha256: string
      created_at: timestamp
  evidence_refs:
    - artifact_id: string
  warnings: []
  errors: []
  created_at: timestamp
```

> **The `agent_result` name is retired.** The block above was named `agent_result` while the envelope was text the Engine parsed out of the model's final message. ADR-0012 made it a typed parse; ADR-0030 made it a **tool input**: the role calls `submit_envelope` with the object above, the MCP bridge validates it against the role's schema at the call boundary, and the Engine reads the validated JSON from the dispatch's envelope sink. The field names and their meanings are unchanged; only the name and the delivery mechanism moved.

**Reconciled per ticket 06 row 11.** L3SF extends this contract with nine typed analysis blocks, one per Worker (plus the inline CI carrier). Each block is `null` on envelopes where it does not apply; the Worker that produced the envelope populates exactly one block. The wire format is identical to the YAML above; the typed blocks live alongside it:

- `triage_analysis` — populated by `agent === "l3sf-triage"` on every T01/T02/T03 proposal (`lib/triage-analysis.ts:TriageAnalysis`).
- `refine_analysis` — populated by `agent === "l3sf-refine"` on every T06 proposal; names the spec file the agent wrote, its version, the acceptance-criteria version, and the 15 template sections it covers (`lib/refine-analysis.ts:RefineAnalysis`).
- `refine_approval` — populated by the human approval gate (`l3sf answer-gate`) at T08/T09/T10; carries the human decision and the exact spec and acceptance-criteria versions it refers to (`lib/refine-analysis.ts:RefineApproval`).
- `implement_analysis` — populated by `agent === "l3sf-implement"` on every T11/T12 attempt; reports the implementation commit or the scope-change rationale (`lib/implement-analysis.ts:ImplementAnalysis`).
- `review_analysis` — populated by `agent === "l3sf-review"` on every T17/T18/T19 proposal; carries the review verdict, the commit under review, and the `review_finding` records (`lib/review-analysis.ts:ReviewAnalysis`).
- `verification_analysis` — populated by `agent === "l3sf-verify"` on every T20/T21/T23 proposal; carries the verdict (`passed | failed | blocked`), the exact commit validated, and the per-criterion status mix (`lib/verify-analysis.ts:VerificationAnalysis`).
- `merge_analysis` — populated by `agent === "l3sf-merge"` on every T28/T29 proposal; carries the merge outcome, the guard-validated branch / commit / strategy, and the full `merge_record` when a merge happened (`lib/merge-analysis.ts:MergeAnalysis`).
- `ci_analysis` — populated by the Orchestrator after running CI inline at T13/T14/T16; carries the classified result of the inline recipe (`lib/ci-classification.ts:CiAnalysis`).
- `duplicate_analysis` — populated by `agent === "l3sf-triage"` on T03 (wontfix-as-duplicate) proposals; carries the candidate ticket ids and similarity reason (`lib/triage-duplicate-detection.ts`).

The Orchestrator must validate the result before recording a transition.

**Status field constraints (reconciled per QA E2E 2026-09-26).** Several transitions enforce a specific `envelope.status` alongside the `proposed_state`:

| Transition | Required `status` | Why |
|---|---|---|
| T12 (implement scope_change) | `human_decision_required` | A scope change is decided by a human, not silently merged |
| T14 (CI retry) | `failed` | A retryable failure fails the run |
| T16 (CI security/compliance) | `human_decision_required` | A policy failure asks for a human decision |
| T17 (review changes_requested) | `failed` | A review that requests changes fails the review |
| T29 (merge conflict) | `human_decision_required` | A merge stopped by a conflict asks for a human decision |

### Dispatch primitive — internal shape (ADR-0011, ADR-0012, ADR-0030)

The external contract is unchanged: `l3sf <verb>` and `runAgent({ role, ... })`
→ a typed `Envelope` (or a refused transition with no state change). The
internal shape has two hosts (ADR-0030): a **subprocess** for the model-loop
roles, and an in-process **subgraph** for the deterministic ones. There is no
provider registry and no model loop owned by the Engine:

```
runAgent({ role, cwd, prompt?, promptArgs?, ticketScope?, ... })
  → role === "planner"        → planner subgraph → FlattenedEnvelope
  → role ∈ {ci, merge}        → deterministic subgraph, no model loop
  → role ∈ {triage, refine, implement, review, verify}
      → resolveDispatchWorkerCwd(input)   // l3sf.config.json → policy gate →
      //   LocalWorkspace (Target) or WorktreeWorkspace at
      //   <L3SF_HOME>/.worktrees/<feature>/<NN>/
      → renderPrompt(...)                 // bundled l3sf-<role>.md + envelope
      //   instruction + promptArgs
      → carrier dispatch (lib/engine/opencode-carrier.ts)
          → buildDispatchProject(...)     // throwaway git project at
          //   /tmp/l3sf-opencode-<role>-<session>; agent file + private config
          → launchBridge(...)             // private `opencode serve`, then poll
          //   GET /api/mcp until the MCP bridge reports `connected`
          → opencode run --server <url> --agent l3sf-<role> --format json
          //   --model <route>   (route resolved by
          //   lib/engine/opencode-carrier-route.ts — the same resolution
          //   `l3sf route` reports)
          → the role reaches the Engine's tools through the bridge, and
          //   produces its envelope by calling `submit_envelope`
          → the bridge validates the envelope against the role's zod schema
          //   at the call boundary and writes it to L3SF_ENVELOPE_OUT
          → the Engine reads the validated JSON back and re-validates it
      → canonical Dispatch Envelope
  → any other role → SPAWN_FAILED refusal: "no carrier registered for role
    '<role>'"
```

A run that ends without calling `submit_envelope` raises `ENVELOPE_NOT_SUBMITTED`;
an envelope the bridge rejects raises `ENVELOPE_PARSE_FAILED`. Both surface
verbatim in the verb's refusal. There is no corrective re-parse: a malformed
envelope is refused in the tool result, so the model corrects it in its own loop.

Role prompts are bundled at `lib/engine/langgraph/prompts/l3sf-<role>.md`
(bundle-first lookup from `L3SF_HOME`). The `ci` subgraph is deterministic —
it runs the inline CI recipe against the implementation commit with no LLM in
the loop (ticket 10). The tools on either host call plain TypeScript services
(`Repository`, `ArtifactStore`, `Workspace`, policy gate) — see the glossary.

An agent must not:

- Change the canonical ticket state
- Bypass a required human gate
- Modify an approved artifact without creating a new version
- Mark an item as `done`
- Treat an unverified claim as evidence
- Reuse evidence from a different commit or specification version

---

# Versioning and Approval Validity

The following artifacts must be versioned:

- Ticket requirements
- Durable specification
- Acceptance criteria
- ADR references
- Implementation commit
- Code review
- Verification results
- Human approvals

Each approval must reference the exact versions it approves.

Example:

```yaml
approval_scope:
  specification_version: spec-12
  acceptance_criteria_version: ac-8
  implementation_commit_sha: 4e7c...
  review_artifact_id: review-31
  verification_artifact_id: verification-19
  target_branch: main
```

**Reconciled per ticket 06 row 12.** L3SF materialises `approval_scope` only at the gate it lives at. The refinement gate carries `refine_approval.spec_version` + `refine_approval.acceptance_criteria_version` (`lib/refine-analysis.ts:RefineApproval`). The merge gate records `human_approval_id` as a string artifact id on the `merge_record` (`lib/merge-analysis.ts:MergeAnalysis.merge_record`) and resolves the full approval back through the audit trail (`mergeApprovalFromAudit`). The merge-agent's gate enforces the no-stale-evidence rule (spec ID #18) by re-reading the audit log and rejecting any approval whose target commit differs from the implementation commit recorded in the last T11 event.

An approval becomes invalid if:

- The approved specification changes
- Acceptance criteria change
- The implementation commit changes
- A material code change is made after review
- A material code change is made after verification
- Required checks are rerun and fail
- The target branch changes in a way that affects the approved result
- The approved merge strategy changes

When an approval becomes invalid, the Orchestrator must route the item to the earliest state whose evidence is no longer valid.

---

# Human Decision Contract

Every human decision must be recorded as:

```yaml
human_decision:
  decision_id: string
  ticket_id: string
  actor_id: string
  decision: approve_refinement | request_changes | approve_merge | reject | clarify | approve_exception
  rationale: string
  specification_version: string | null
  acceptance_criteria_version: string | null
  implementation_commit_sha: string | null
  evidence_refs:
    - artifact_id: string
  timestamp: timestamp
```

**Reconciled per ticket 06 row 13.** L3SF only fully materialises this contract at the refinement gate (as `refine_approval`, populated by the Orchestrator when recording the user's T08/T09/T10 decision). The merge gate records a string `human_approval_id` and resolves it back to a full block through the audit trail (`mergeApprovalFromAudit`). Other decision points (`clarify`, `approve_exception`, scope change at T25) record an audit `note` event with the rationale; they do not carry a typed envelope.

A human approval is not valid if it lacks:

- An identifiable authorized actor
- A timestamp
- A decision type
- A rationale
- Required evidence references
- The relevant specification, criteria, or commit version

---

# Agent Responsibilities

## Triage Agent

The Triage Agent must:

- Determine whether the request is valid and in scope
- Identify missing information
- Classify the work type
- Estimate urgency and impact
- Detect likely duplicates
- Identify dependencies and risks
- Recommend one of:
  - `needs-info`
  - `ready-to-spec`
  - `wontfix`

Triage proposes exactly these three outcomes (T01 / T02 / T03). `blocked` is legal
in the state machine (activated in `ac63f71`) but no current-scope Sub-agent
proposes it — the state is reachable through the API, not through a role.

Duplicate detection must produce:

```yaml
duplicate_analysis:
  is_duplicate: true | false | uncertain
  candidate_ticket_ids: []
  similarity_reason: string
  recommended_action: link | close_as_duplicate | continue_investigation
```

The Triage Agent may not close a ticket as a duplicate without recording the related ticket and rationale.

## Ticket Refinement Agent

The Ticket Refinement Agent must produce:

- Problem statement
- Goals and non-goals
- User or system behavior
- Functional requirements
- Non-functional requirements
- Testable acceptance criteria
- Edge cases
- Error-handling requirements
- Dependencies
- Data and migration considerations
- Security and privacy considerations where applicable
- Observability requirements
- Rollback considerations
- Applicable ADRs
- Open questions

Acceptance criteria must be specific, observable, and testable.

The specification must identify its version and the exact acceptance criteria version.

## Implementation Agent

The Implementation Agent must:

- Implement only the approved scope
- Follow the approved specification and ADRs
- Add or update tests
- Add required configuration, migrations, and documentation
- Avoid unrelated refactoring
- Record the resulting commit SHA
- Report known limitations and unresolved risks

If implementation requires a scope change, the agent must not proceed. It must propose T12 and request human decision.

## CI System

The CI System must:

- Build the implementation
- Run required static checks
- Run automated tests
- Run configured security and dependency checks
- Record tool versions and configuration
- Associate results with the exact implementation commit
- Produce reproducible logs and reports

**Current-scope carrier (reconciled per ticket 06 row 2; updated for ADR-0011 and ADR-0030):** CI runs through the same dispatch seam as every other transition: the `l3sf` Engine hands the `ready-for-ci` ticket to the `ci` role, and the `ci` subgraph (`lib/engine/langgraph/subgraphs/ci.ts`) executes the deterministic inline recipe (the `lib/ci-runner.ts` steps) against the exact T11 commit, recording `test-report` + `build-log` artifacts. The result is a `ci_analysis` block on a `ci` dispatch envelope (ADR-0008) routed to T13/T14/T16 under the audit actor `l3sf-orchestrator`. The CI role has no model loop, so it is the one Worker the opencode carrier does not host. External CI integration is deferred scope.

CI failures must be classified as:

```text
implementation failure
test failure
static-analysis failure
security or compliance failure
infrastructure failure
dependency failure
flaky or indeterminate result
```

Only reproducible implementation or test failures should automatically return to `ready-to-implement`. Infrastructure and policy failures require `blocked` (T15) or `awaiting-human-decision` (current-scope substitute for T15/T22/T30).

## Code Review Agent

The Code Review Agent must assess:

- Correctness
- Scope compliance
- Maintainability
- Design quality
- Security
- Data safety
- Performance where relevant
- Test quality
- Migration safety
- Documentation
- ADR compliance
- Observability and operability

Every finding must include:

```yaml
review_finding:
  finding_id: string
  severity: blocking | non_blocking | informational
  file: string
  location: string
  description: string
  impact: string
  recommendation: string
```

A review may approve only when no blocking findings remain.

## Verification Agent

The Verification Agent must:

- Verify the exact reviewed commit
- Validate every acceptance criterion
- Run required end-to-end or behavioral checks
- Record commands and environment details
- Produce reproducible proof artifacts
- Identify unverified criteria explicitly
- Distinguish product failures from environment failures

Verification evidence must include:

```yaml
verification:
  commit_sha: string
  acceptance_criteria_results:
    - criterion_id: string
      status: passed | failed | not_run | blocked
      evidence_refs: []
      notes: string
  commands_run: []
  environment:
    operating_system: string
    runtime_versions: {}
    dependency_lock_hash: string | null
  result: passed | failed | blocked
```

Verification cannot pass if any required acceptance criterion is failed, unverified, or blocked.

## Merge Agent

The Merge Agent must verify:

- The target branch is correct
- The approved commit is current
- Human merge approval is valid
- Review approval is valid
- Verification evidence is valid
- Required checks pass
- No unresolved blocking findings exist
- The merge strategy is authorized
- Branch protection requirements are satisfied

The Merge Agent must record:

```yaml
merge_record:
  ticket_id: string
  source_branch: string
  target_branch: string
  approved_commit_sha: string
  merge_commit_sha: string
  merge_strategy: merge | squash | rebase
  merged_at: timestamp
  verification_artifact_id: string
  review_artifact_id: string
  human_approval_id: string
```

The Merge Agent may not merge a commit that differs materially from the commit referenced by human approval.

---

# Failure and Recovery Paths

| Exception | Detection Point | Response | Recovery State | Scope |
| --- | --- | --- | --- | --- |
| Missing context | Triage or refinement | Request the needed information and pause progress | `needs-info` | current scope |
| Specification disagreement | Human review | Revise and resubmit the specification | `ready-to-spec` | current scope |
| Scope change | Human decision or implementation | Return to refinement before changing approved scope | `ready-to-spec` | current scope |
| Build failure | CI | Fix the implementation and rerun validation | `ready-to-implement` | current scope |
| Test failure | CI or verification | Fix the implementation or tests and rerun validation | `ready-to-implement` | current scope |
| Flaky or indeterminate test | CI or verification | Retry according to policy or escalate | `awaiting-human-decision` (current-scope substitute for `blocked`) | current scope |
| Review finding | Code review | Address blocking findings and resubmit | `ready-to-implement` | current scope |
| Security or compliance concern | CI, review, or verification | Escalate for explicit human decision | `awaiting-human-decision` | current scope |
| External dependency failure | Runtime or operations | Pause work and capture blocker | `awaiting-human-decision` or `blocked` | current scope |
| Human decision required | Any applicable gate | Request explicit human action | `awaiting-human-decision` | current scope |
| Merge conflict | Merge | Preserve evidence, report conflict, request decision | `awaiting-human-decision` | current scope |
| Merge infrastructure failure | Merge | Capture infrastructure evidence and pause | `awaiting-human-decision` (current-scope substitute for T30) | current scope |
| Rejected work | Human decision | Close the issue with rationale | `wontfix` | current scope |

**Reconciled per ticket 06 row 15.** The `blocked` transitions were activated in `ac63f71` (see the ADR-0005 amendment), so the state is legal; current scope still substitutes `awaiting-human-decision` (T16, T23, T29) for blocked-adjacent failure modes per ADR-0005 because no Sub-agent proposes `blocked`.

---

# Global Invariants

> **Scope markers (reconciled per ticket 06 row 16):** invariants marked **[1]** are enforced by current-scope code (`lib/audit-log.ts`, `lib/orchestrator-decide.ts`, `lib/ticket-file.ts`, the 13-step decision procedure in `lib/orchestrator-decide.ts`, ADR-0005). Invariants marked **[2]** are deferred scope — they describe behaviour that requires either external CI integration, persistent blocked-state storage, append-only FS-level enforcement, or human-in-loop contracts the runtime does not yet codify in `lib/`.

1. **[1]** Only the Orchestrator may change the canonical ticket state.
2. **[1]** Agents may propose transitions but may not bypass guards.
3. **[1]** Every transition must use a valid transition ID.
4. **[1]** Every transition must include:
   - Current state
   - Proposed state
   - Reason
   - Actor
   - Timestamp
   - Evidence references where applicable
5. **[1]** Every state transition must be recorded in an append-only audit log.
6. **[1]** Human approval must include actor, timestamp, decision, rationale, and evidence references.
7. **[1]** Human approval applies only to the exact artifact versions and commit SHA it references.
8. **[1]** Any material change invalidates downstream review, verification, or approval evidence.
9. **[1]** Agents must be idempotent.
10. **[1]** Retrying an operation must not duplicate commits, comments, migrations, approvals, or merge operations.
11. **[1]** Every agent operation must have a unique `operation_id`.
12. **[2]** Immutable artifacts must be content-addressed or protected by a content hash.
13. **[1]** The Orchestrator must reject stale transition proposals.
14. **[1]** `done` is terminal unless an explicit reopen transition is added.
15. **[1]** No agent may mark an item `done` directly.
16. **[1]** Acceptance criteria and approved scope may not be changed after refinement approval without returning to the refinement gate.
17. **[1]** Security, privacy, data-loss, migration, and compliance concerns require human escalation.
18. **[1]** An item may enter `ready-to-merge` only after:

- CI validation passes
- Code review is approved
- Behavioral verification passes
- Human merge approval is recorded
  1. **[1]** An item may enter `done` only after the Merge Agent records a successful merge.
  2. **[1]** A merge approval is invalid if the approved commit, target branch, required checks, or merge strategy changes materially.
  3. **[1]** Terminal states may not transition without an explicit, separately defined reopen policy.
  4. **[2]** The Orchestrator must preserve the previous active state when an item enters `blocked`.
  5. **[1]** The Orchestrator must never infer human approval from silence, comments without an explicit decision, or agent recommendations.
  6. **[2]** Required documentation, migration, rollback, and operational artifacts must be complete before closure. **(See §"Exit Criteria for `done`" below.)**
  7. **[2]** Evidence must be reproducible or explicitly marked as non-reproducible with human approval.

---

# Audit Log Requirements

Every state transition must append an audit event:

```yaml
audit_event:
  event_id: string
  ticket_id: string
  transition_id: string
  from_state: string
  to_state: string
  actor_type: orchestrator | agent | human | system
  actor_id: string
  operation_id: string
  reason: string
  evidence_refs: []
  timestamp: timestamp
```

**Reconciled per ticket 06 row 17 (see ADR-0006).** For `note` events emitted before the first transition — specifically, intake `intake normalized` audit events (`lib/orchestrator-intake.ts:intakeAuditEvent`) — `transition_id`, `from_state`, and `to_state` are empty strings by design. Intake is pre-state-machine; the ticket has no prior or next canonical state at the moment intake runs. The validator (`lib/audit-log.ts:validateAuditEvent`) permits the empty-string spelling (`isStringOrEmpty` checks on `transition_id`, `from_state`, `to_state`). For every other audit event, the three fields are populated. This is the canonical exception to the "always populated" rule.

**Reconciled per ticket 11.** For `rejection` events emitted by intake refusals (`lib/orchestrator-intake.ts:intakeRefusalEvent`, written by `lib/intake-runtime.ts:runProductionIntake`), the same empty-string exception applies — `transition_id`, `from_state`, and `to_state` are all empty because no transition happened; the rejection is recorded to mark that intake was attempted and refused. The runtime carrier records the rejection best-effort: when the body has a parseable `## Audit` heading (`intake.already_in_flight`), the rejection is appended as a `rejection` audit event. When the body has no `## Audit` heading but is otherwise a parseable L3SF ticket (`intake.audit_heading_missing`), the carrier materialises the `## Audit` heading and appends the rejection — the refusal IS recorded. Only when the body is not a parseable L3SF ticket (`intake.not_a_l3sf_ticket`) does `appendAuditEventToTicket` throw, and the runtime catches the error; the refusal is returned to the caller without an audit record. `classifyIntake` guarantees the boundary: the two recorded reasons are emitted only for bodies that parse as a L3SF ticket, so the silent-skip path is exactly `intake.not_a_l3sf_ticket`. The known partial deviation is documented at `.scratch/l3sf-dev-tooling/issues/11-record-intake-refusals.md`.

The audit log must be append-only. Existing events may not be edited or deleted. Corrections must be recorded as new events.

---

# Exit Criteria for `done`

> **Deferred scope (reconciled per ticket 06 row 18):** the 14-item closure checklist below is not enforced by current-scope code. Items already covered by `lib/merge-analysis.ts:validateMergeAnalysis` (commit shape, merge strategy, branch protection) are enforced today; the rest are deferred. Deferred-scope work will add an exit-criteria gate at T28.

An item may transition to `done` only when all applicable conditions are satisfied:

- [ ] Required validation completed successfully
- [ ] All required acceptance criteria passed
- [ ] Code review approved with no unresolved blocking findings
- [ ] Required human approvals recorded
- [ ] Approved implementation commit was merged
- [ ] Merge commit SHA recorded
- [ ] Target branch recorded
- [ ] Merge timestamp recorded
- [ ] Documentation updated where required
- [ ] Database migrations reviewed and recorded where applicable
- [ ] Rollback or recovery instructions recorded where applicable
- [ ] Release or deployment decision captured where applicable
- [ ] Final state is consistent with the approved specification
- [ ] All evidence references are available and immutable
- [ ] No unresolved blocker, security issue, compliance issue, or human decision remains

---

# Orchestrator Decision Procedure

> **Superseded as a prompt, retained as a contract.** The 13-step procedure
> below is now the pure function `decide()` in `lib/orchestrator-decide.ts`
> (implementing `DecideTransition`), which the `l3sf` write verbs invoke under
> `lib/engine/dispatch.ts` and the per-ticket `flock` (ADR-0003, ADR-0007).
> The Engine reads the current state, validates guards and artifacts, and
> applies or rejects the transition exactly as enumerated here.

For every proposed action, the procedure must execute the following steps:

1. Load the current canonical ticket state.
2. Load the proposed transition and transition ID.
3. Confirm that the transition's `From State` matches the current state.
4. Validate all transition guards.
5. Validate required artifacts and evidence.
6. Confirm that approvals apply to the current specification, acceptance criteria, and commit.
7. Confirm that no unresolved blocking findings exist.
8. Confirm that no required human decision is missing.
9. Confirm that the transition does not bypass a workflow gate.
10. Append the transition to the audit log.
11. Update the canonical state.
12. Emit the updated state and transition evidence.
13. If the transition fails validation, leave the state unchanged and record the rejection reason.

The Orchestrator must prefer pausing in `awaiting-human-decision` or `blocked` over making an irreversible or consequential assumption.

---

# Bridge surface

A partial MCP bridge ships with L3SF for off-engine callers. The bridge is deliberately a parallel surface to the canonical state machine: it writes artifacts (`.scratch/<feature>/spec.md`, per-ticket files) but does not transition state, does not append to `## Audit`, and does not relax the precondition guard landed in `f7e72b8`.

The bridge (`bin/l3sf-mcp.ts`, ADR-0001 ticket 03 + ADR-0028) exposes exactly the tools in `READ_ONLY_TOOL_NAMES ∪ SPEC_WORKFLOW_TOOL_NAMES` over the MCP stdio transport. `STATE_MUTATING_TOOL_NAMES` is deliberately absent.

| Set | Members | Off-engine contract |
|---|---|---|
| `READ_ONLY_TOOL_NAMES` | `read_file`, `search_files`, `search_content`, `context7_query`, `web_search`, `list_artifacts`, `read_artifact`, `git_status` | Read-only. No state changes. `web_search` is gated by the policy gate's `webSearch` opt-in (ADR-0017), same as the engine. |
| `SPEC_WORKFLOW_TOOL_NAMES` | `l3sf_refine`, `l3sf_to_tickets` (ADR-0028) | Writes `.scratch/<feature>/spec.md` and per-ticket files off-engine. Tickets arrive at `needs-triage` and enter the canonical pipeline via `l3sf intake` unchanged. |
| `STATE_MUTATING_TOOL_NAMES` | `skill_run`, `apply_patch`, `edit_file`, `write_file`, `append_audit`, `create_commit`, `run_tests`, `run_typecheck`, `run_command`, `inspect_git_diff`, `write_todo` | **Deliberately absent.** Naming one returns a typed `ToolNotAvailable` JSON-RPC result. The engine's CI / Implement / Verify subgraphs do not run. |

A tool in `TOOL_NAMES` that escapes all three lists is a contract bug. `tests/mcp/server.test.ts` asserts the union property; the test is the regression pin for ADR-0028.

The bridge maps each spec-workflow failure mode to a JSON-RPC error envelope with a stable `error` discriminator: `MissingIntent`, `MissingSections`, `SpecNotFound`, `BraveSearchUnavailable`, `NotYetImplemented`. The chain skills (`l3sf-to-spec`, `l3sf-refine`, `l3sf-research`, `l3sf-to-tickets`) carry their own off-engine refusal — the bridge is a parallel surface, not a back-door. The full contract is at `docs/agents/off-engine-skill-contract.md`; the load-bearing tests are at `tests/skills/off-engine-guard.test.ts` and `tests/mcp/server.test.ts` (three-set union).

---

# Document history

- **v0.7 (this file, 2026-10-31)** — carrier reconciliation pass (ADR-0030). Top banner adds ADR-0030 and corrects the ADR-0011 / ADR-0012 description. Role section now describes the opencode carrier rather than an in-process LangGraph role loop. The dispatch-primitive box is rewritten as the two-host shape (carrier for the five model-loop roles, subgraph for the deterministic ones), including the `submit_envelope` boundary, the bridge readiness gate, and the `ENVELOPE_NOT_SUBMITTED` / `ENVELOPE_PARSE_FAILED` codes. The Agent Execution Contract block is renamed from `agent_result` to `envelope`, with a note on the delivery change. The transition table's "Phase" column becomes "Scope" and reads **current scope** on every row — the `scope` flag is `true` for every definition and the `blocked` family was activated in `ac63f71`. Blocked-State Persistence is marked partially implemented (three frontmatter fields exist; the decision layer does not populate them). Triage's outcome list drops `blocked`. The bridge-surface table is corrected to the current tool sets (8 read-only, 11 state-mutating). No semantic change to the workflow, state machine, audit log, or invariants.
- **v0.6 (this file, 2026-09-28)** — doc alignment pass. Top banner adds ADR-0012 (typed envelopes via Output.object); dispatch-primitive box updated to reflect the ADR-0012 in-process `Output.object` parse boundary and removal of the text-extraction/repair-loop layers. No semantic changes to the workflow, state machine, audit log, or invariants.
- **v0.5 (this file, 2026-09-26)** — QA E2E reconciliation pass. Corrected T03 owner from "Orchestrator after Maintainer recommendation" to "Triage Agent proposes; Orchestrator records" (T03 is dispatched by `l3sf-triage` per `lib/orchestrator-decide.ts`). Added T20-vs-T23 routing note documenting that the from-to lookup returns T20 first and the engine resolves the correct ID from `verification_analysis.result` (`passed` → T20, `blocked` → T23). Added the `agent_result.status` constraint table documenting that T12, T14, T16, T17, and T29 require specific `status` values alongside `proposed_state`.
- **v0.4 (this file, 2026-09-24)** — consolidation pass: engine-inversion spec retired as historical reference. Banner and Role section updated to reflect the in-process LangGraph subgraph carrier (ADR-0011). Current-scope CI notes updated to point at the `ci` subgraph (`lib/engine/langgraph/subgraphs/ci.ts`) instead of the retired `agents/l3sf-ci.md` worker file. No semantic changes to the workflow, state machine, audit log, or invariants.
- **v0.3 (this file, 2026-09-18)** — cut-over supersession (ticket 06). Top banner
  marks the post-inversion truth (`.scratch/engine-inversion/spec.md`, ADR-0007/0008).
  Role section rewritten for the engine-inverted architecture; current-scope CI notes
  updated to describe the dispatched `ci` role through the same dispatch seam;
  "Orchestrator Decision Procedure" reframed as the contract the Engine's pure
  `decide()` in `lib/orchestrator-decide.ts` implements. Workflow / state machine /
  transition table / audit / artifact sections unchanged and still enforced.
- **v0.2 (this file, 2026-09-17)** — promoted to authoritative. Reconciled against `lib/`, the orchestrator prompt, and CONTEXT.md (now GLOSSARY.md) per ticket 06. ADR-0006 codifies the audit_event empty-state exception for pre-state-machine intake events. T31/T32 and the `blocked`-state persistence contract documented as deferred scope. CI System marked as the current-scope inline recipe (Orchestrator + `lib/ci-runner.ts`) rather than a peer Sub-agent (ADR-0005).
- **v0.1 (prior `spec-draft.md`)** — preserved at `.scratch/conversational/spec-draft.md` for historical reference.
