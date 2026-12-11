---
status: proposed
---

# `l3sf-ci` role card surfaces the policy invariants the Engine enforces

The `l3sf-ci` role card (`agents/l3sf-ci.md`) is currently a 7-line pointer to the Engine code that runs inline CI. The Engine is the agent: `lib/ci-runner.ts` executes the recipe, `lib/ci-classification.ts` classifies the result, `lib/engine/langgraph/subgraphs/ci.ts` is a deterministic three-node StateGraph with no LLM call. The role card was thin because the behavior lives in typed code, not in a prompt the LLM re-interprets each run.

That thinness hides the policy surface. A reviewer auditing the CI gate from the doc layer cannot tell whether a 10-minute timeout is enforced, whether untrusted diffs are blocked, or whether secret detection runs — every one of those policies is in the upstream `factory-ci-gate.md` as a named bullet, and the absence here looks like an oversight rather than a deliberate gap.

## Context

The upstream reference at `agents/factory/.opencode/agents/factory-ci-gate.md` is a 353-line procedural document with eight named checks (AC validation, syntax/types, tests, lint, format, secret detection, change-scope, spec-conformance), a five-status vocabulary (PASS / FAIL / BLOCKED / NOT_AVAILABLE / NOT_APPLICABLE), a command-execution guardrail section (timeout cap, untrusted-diff handling, no file mutation), and a batch feedback channel. A side-by-side comparison against `l3sf-ci` (the proposed comparison is in this ADR's commit message) found six gaps (G1–G6 below).

L3SF inverts the upstream's shape: the LLM is not the gate, the Engine is. That is the right call — the deterministic classifier with a typed transition table is more reliable than an LLM re-reading a 350-line prompt — but it shifts the doc obligation. The role card is the only surface a non-code reviewer can audit, so it must surface the policies the code enforces without re-implementing them.

## Decision

### Role card = pointer + policy surface

`agents/l3sf-ci.md` stays a role card (heading + Role + Subgraph + Prompt + Audit actor + Key behaviors, matching the other role cards in `agents/`). The new addition is a **Policy invariants** section that:

1. Names the policy.
2. Names the code module that enforces it.
3. Names the upstream reference convention when one exists.
4. Surfaces known gaps as bullets, not as oversights.

The card does **not** re-implement the policy in prose. If a future reader wants the timeout algorithm, they open `lib/ci-runner.ts` › `runShellCommand`; the bullet just tells them a timeout doesn't exist yet and points at the upstream convention (10-minute cap).

### Gaps that are not in this ADR's scope

G1. No per-step timeout. The card names it; fixing it is a follow-up ticket against `lib/ci-runner.ts`.
G2. No untrusted-diff policy. Same pattern.
G3. No secret detection. Owned by `l3sf-review` / `l3sf-verify`; a recipe change (add a `gitleaks` step) is the only honest way to add it inside `l3sf-ci`.
G4. No change-scope or spec-conformance check. Owned by `l3sf-review` and `l3sf-verify`; not a `l3sf-ci` concern.
G5. No qualitative feedback channel. The `ci_analysis` envelope carries the routing decision; a feedback field is a future envelope change.
G6. T15 (infrastructure → `blocked`) is a legal transition (activated in `ac63f71`). Current scope routes to `awaiting-human-decision` via T16. The card names both the classifier output and the current-scope routing so the blocked transition is on the record.

### The four-transition table is the card, not the seven-bucket vocabulary

The classifier produces one of seven `failure_classification` values; the role card's routing table is the four-transition projection (T13/T14/T15/T16) with the current-scope substitution spelled out. The seven-bucket vocabulary is named in the invariants bullet and the code path, not in a redundant table.

### Coupling rule

Any future change that lifts, splits, or adds a CI policy must update both the role card bullet and the named module in the same commit. The card is a review surface, not a soft comment.

## Consequences

- **Updated role card** at `agents/l3sf-ci.md`. Same heading style as the other eight role cards; adds a "Policy invariants" section, a "Routing" table, an "Artifacts" section, an expanded "Key behaviors" list, and a "Gaps" section.
- **No code change.** Every policy named in the role card is already enforced (or deliberately not enforced) by `lib/ci-runner.ts` and `lib/ci-classification.ts` as of this commit. The card documents existing behavior.
- **No new transition, no new state, no new dispatch entry.** The four CI transitions (T13/T14/T15/T16) are unchanged; the role card documents the current-scope routing rule for T15, not a new state.
- **Six candidate tickets** named in the Gaps section, each addressing a known limitation. None of them is in scope for this ADR; each is a future implement pass.
- **Reviewer ergonomics.** A code-only review of the CI gate is now two reads: the role card for the policy surface, the named module for the algorithm. The card never lies about what the code does — if the card and the module disagree, the module wins and the card is the bug.

## Considered alternatives

- **Re-implement the upstream `factory-ci-gate.md` shape inside L3SF.** Rejected: the upstream's eight checks include several (secret detection, change-scope, spec-conformance) that are owned by other L3SF sub-agents by design. Forcing `l3sf-ci` to own them creates a second opinion in the gate, with the classifier's deterministic output and the LLM's check disagreeing on the same input. The Engine-as-agent shape is correct; only the doc surface was thin.
- **Make the role card a link to a long-form CI policy doc.** Rejected: introduces a second doc to drift. The role card is the audit surface; expanding it inline keeps the policy surface reviewable in one read.
- **Promote the four-transition table to a sixth state-machine section.** Rejected: T13/T14/T15/T16 are transitions, not states. The state machine already names them; the role card documents the current-scope routing rule for T15, which the state machine also documents in its T16 guard language. Two places say the same thing on purpose; a sixth section would be a third.
- **Add the G1–G6 gaps as in-line TODOs in the code.** Rejected: drift between code TODOs and the role card. The card's "Gaps" section is the single source of truth for known limitations; any future ticket that closes a gap edits the card in the same commit.
- **Defer this ADR until the gaps are closed.** Rejected: a thin role card is worse than a role card that admits what it doesn't do. The card is the surface that prevents "the gate doesn't enforce timeouts" from being discovered by a reader who only looks at the docs.

## Future

- **G1 ticket**: per-step timeout in `runShellCommand`, target 10-minute cap, surface a `BLOCKED` step result with reason `"timed out after 600000ms"`. Update the role card and the named module in the same commit.
- **G2 ticket**: untrusted-diff policy in the CI subgraph's `run` node, blocking `npm install` and arbitrary script execution for diffs from untrusted sources. The role card's policy bullet turns from a gap into an invariant.
- **G3 ticket**: add a `gitleaks` step to `ciStepsFromPackage` (or a peer) for projects that declare it. Recipe change, not a CI change.
- **G5 ticket**: extend the envelope to carry an optional `feedback` field. Mirrors the upstream `## Feedback` block; the orchestrator persists it to a batch feedback file.

## Supersedes

None. The earlier `l3sf-ci.md` (7 lines) was a pointer; this ADR records the decision to keep the pointer shape and surface the policies inline rather than to expand into a procedural doc.
