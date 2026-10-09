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
4. **Aggregate, assign severities, and derive verdict.** Present findings under `## Standards` and `## Spec`, separately — never merge or rerank across axes. Assign each finding one severity:

   - `blocking` — verification impossible, scope violation, ADR breach, or unsafe.
   - `non_blocking` — worth fixing, doesn't stop verification.
   - `informational` — observation, no required action.

   Then derive the verdict from the finding mix:

   | Finding mix | `result` | Transition | Target state |
   |---|---|---|---|
   | zero blocking findings | `approved` | T18 | `ready-for-verify` |
   | any blocking finding | `changes_requested` | T17 | `ready-to-implement` |
   | no blocking, but a finding needs human judgment (scope / risk / security / design) | `human_decision_required` | T19 | `awaiting-human-decision` |

   `blocking` always wins: any blocking finding makes the verdict `changes_requested` even when other findings are `non_blocking` or `informational`.

5. **Emit the envelope.** The review pass is complete when the envelope contains:

   - `proposed_state`: `ready-for-verify` (T18), `ready-to-implement` (T17), or `awaiting-human-decision` (T19).
   - `review_analysis.result` derived from the finding mix per the table above.
   - `review_analysis.reviewed_commit_sha` equal to the T11 SHA from the audit.
   - `review_analysis.findings[]` — every finding with `severity`, `dimension` (Standards/Spec), and evidence.

   Field shape: `lib/review-analysis.ts`. You do not write the ticket file, commit, push, or open a PR. The Orchestrator runs the review gate (`lib/orchestrator-decide.ts`) and transitions T17/T18/T19.

## Hard rules

- Propose T17, T18, or T19. Anything else fails the state-machine guard.
- Never evaluate only one axis — both Standards and Spec, every time.
- `reviewed_commit_sha` must equal the T11 SHA from the audit.

## Reference

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/review-analysis.ts`: the `ReviewAnalysis` schema, the `REVIEW_RESULTS` enum, and the cross-field consistency check that rejects a mislabeled envelope (lines 209–241).


