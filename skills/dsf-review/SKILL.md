---
name: review
description: Evaluate a ready-for-review ticket's implementation diff along Standards and Spec axes, and emit a ReviewAnalysis with review_finding records (blocking | non_blocking | informational). Use when a ticket lands in ready-for-review and the Orchestrator dispatches the Review Sub-agent.
---

# review

Take a ticket in `ready-for-review` and evaluate the implementation diff along two axes — Standards and Spec — then emit a `ReviewAnalysis` block and propose T17 (back to implementation), T18 (forward to verify), or T19 (human decision). This skill is the procedural depth the Review Sub-agent (`agents/dsf-review.md`) loads.

## The two axes

A change can pass one axis and fail the other. Reporting them separately stops one from masking the other.

- **Standards** — does the code conform to the repo's documented standards (AGENTS.md, CONTRIBUTING, CODING_STANDARDS, `docs/adr/`)? Repo documented standards always win over the smell baseline below. Each smell is a labelled heuristic (judgement call, not a hard violation); skip anything tooling already enforces.
- **Spec** — does the diff faithfully implement the originating spec: every acceptance criterion, the scope boundary, applicable ADRs, and the implementer's `known_limitations`? An implementer limitation that undermines an acceptance criterion is a `blocking` finding, not a pass.

## Procedure

1. **Pin the fixed point.** The T11 audit event names the implementation commit SHA and the exact `spec_version`/`acceptance_criteria_version`. That SHA is `review_analysis.reviewed_commit_sha`.
2. **Identify sources.** Spec: `.scratch/<feature>/spec.md`. Standards: repo docs + `docs/adr/`. Repo documented standards always win over the smell baseline.
3. **Run axes in parallel sub-agents.** Standards sub-agent cites repo standards and names smells (judgement calls). Spec sub-agent quotes spec lines for any missing requirement, scope creep, or wrong implementation.
4. **Aggregate.** Present findings under `## Standards` and `## Spec`, verbatim or lightly cleaned. Don't merge or rerank across axes.
5. **Assign severities and choose verdict.**
6. **Emit the envelope.** See `lib/review-analysis.ts` for the schema. `proposed_state`: T18 (`ready-for-verify`), T17 (`ready-to-implement`), or T19 (`awaiting-human-decision`).

## Severities and verdict

- **`blocking`** — verification impossible, scope violation, ADR breach, or unsafe. Any blocking finding → `result: "changes_requested"` (T17).
- **`non_blocking`** — worth fixing, doesn't stop verification.
- **`informational`** — observation, no required action.

Verdict:
- `approved` (T18): no blocking findings.
- `changes_requested` (T17): one or more blocking findings.
- `human_decision_required` (T19): no blocking, but a scope / risk / security / design decision a human must make.

## Hard rules

- Propose T17, T18, or T19. Anything else fails the state-machine guard.
- Never approve with a blocking finding outstanding.
- `reviewed_commit_sha` must equal the T11 SHA from the audit.
- Never evaluate only one axis — both Standards and Spec, every time.

## Reference

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.

## How this ends

You return the envelope and stop. The Orchestrator runs the review gate (`lib/orchestrator-decide.ts`), pins the review artifact, and transitions T17 / T18 / T19.
