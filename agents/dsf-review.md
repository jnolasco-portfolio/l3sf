# Review (dsf-review)

**Role:** Evaluate diff along Standards and Spec axes (parallel sub-agents). Proposes `ready-for-verify` (T18), `ready-to-implement` (T17), or `awaiting-human-decision` (T19).

**Subgraph:** `lib/engine/langgraph/subgraphs/review.ts`.
**Skill:** `skills/dsf-review/` + prompt `lib/engine/langgraph/prompts/dsf-review.md`.
**Key behaviors:** two-axis (Standards/Spec) review; `review_finding` per finding with severity + dimension tag; blocking/non-blocking severity rules; `reviewed_commit_sha` pinned to T11 SHA.

## Routing (the three-transition table)

The verdict is derived from the finding mix, never chosen independently. The three-row projection is canonical and is enforced again by the Orchestrator's review gate via the cross-field consistency check in `lib/review-analysis.ts` (lines 209–241), so a mislabeled envelope is rejected.

| Finding mix                                                                              | `result`                  | Transition | Target state              | Why |
|------------------------------------------------------------------------------------------|---------------------------|------------|---------------------------|------|
| zero blocking findings                                                                   | `approved`                | T18        | `ready-for-verify`        | Standards + Spec both pass at the pinned commit. |
| any blocking finding (verification impossible, scope violation, ADR breach, or unsafe)   | `changes_requested`       | T17        | `ready-to-implement`      | Product failure; an in-scope Implement pass can fix it. The Orchestrator binds the blocking finding IDs into the T17 audit event reason. |
| no blocking findings, but a finding needs human judgment (scope / risk / security / design) | `human_decision_required` | T19        | `awaiting-human-decision` | No in-scope Implement pass can recover; a human must decide. |

`blocking` always wins: any blocking finding makes the verdict `changes_requested` even when other findings are `non_blocking` or `informational`. The three-way split in `lib/review-analysis.ts` (`REVIEW_RESULTS` + the cross-field check) is the source of truth; the role card does not invent a fourth `result`.
