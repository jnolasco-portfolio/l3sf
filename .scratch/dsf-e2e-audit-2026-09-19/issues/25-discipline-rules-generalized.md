# 25: Generalize tickets 22 / 23 / 24 discipline rules to every DSF role agent

Tickets 22 (refine stale-evidence), 23 (implement empty-analysis), and 24
(implement commit-record missing artifact_id) all surface the same
worker-emit gap — the LLM omitted a field the engine requires. Tickets 22
and 23 added Hard rules to `agents/dsf-refine.md` and
`agents/dsf-implement.md`. The same risk applies to every other role:

| Role | evidence_refs | analysis block | output_artifacts |
| --- | --- | --- | --- |
| triage | cited the issue file path? | `triage_analysis` empty? | inline spec — needs `artifact_id` |
| ci | cited the ticket path? | `ci_analysis` empty? | CI logs/reports — needs `artifact_id` |
| review | cited a non-produced file? | `review_analysis` empty? | review report — needs `artifact_id` |
| verify | cited the ticket path? | `verification_analysis` empty? | verify write-up — needs `artifact_id` |
| merge | cited the ticket path? | `merge_analysis` empty? | merge-record — auto-derives from `sha` |

**Found during E2E 2026-09-21 (run17).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/25-disciplines-generalized-across-roles.md`.

**What to change:**

- `agents/dsf-{triage,ci,review,verify,merge}.md` — append the three
  discipline rules to the Hard rules section (CI has none — create the
  section). Each rule says, in role-specific terms:
  1. Never cite a non-produced artifact as evidence.
  2. Never return an empty `<role>_analysis`.
  3. Every `output_artifacts[]` row must carry `artifact_id`.
- `tests/agent-frontmatter-audit.test.ts` — three generalized tests that
  iterate every role asserting each discipline rule is present.

**Blocked by:** None. (Tickets 22, 23, 24 done.)

**Status:** done

- [x] Three discipline rules appended to triage / ci / review / verify / merge.
- [x] Generalized audit tests assert all three rules across all 7 roles.
- [x] tsc clean; full suite green.
