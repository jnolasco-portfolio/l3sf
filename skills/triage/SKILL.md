---
name: triage
description: Classify an incoming request, run duplicate detection against .scratch/, and emit a TriageAnalysis with classification + duplicate_analysis blocks.
---

# triage

Classify an incoming ticket under `.scratch/<feature>/issues/`, run duplicate detection against every other ticket in `.scratch/`, and propose exactly one Phase 1 transition out of `needs-triage`: T01 (`needs-info`), T02 (`ready-to-spec`), or T03 (`wontfix`). The Orchestrator enforces the state machine; this skill is the procedural depth the Triage Sub-agent loads when it runs.

A modified copy of matt-pocock's [triage](https://github.com/mattpocock/skills) skill, adapted to DSF's state-machine output contract and the read-only tool allowlist. See `docs/agents/issue-tracker.md` for the ticket layout and `docs/agents/triage-labels.md` for the role vocabulary.

## Reference docs

- `CONTEXT.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Workflow`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/triage-analysis.ts`: the `TriageAnalysis` schema and validator — the only output shape the Orchestrator accepts in `agent_result.triage_analysis`.
- `lib/triage-duplicate-detection.ts`: the deterministic duplicate-detection heuristic — tokenize + Jaccard + stop-word filtering, with a `DEFAULT_SIMILARITY_THRESHOLD` of 0.5. Use it as a starting point; override with judgement when semantic duplicates evade the heuristic.

## Output contract

You produce one `TriageAnalysis` per invocation:

```json
{
  "classification": {
    "work_type": "feature" | "bug" | "refactor" | "chore" | "docs" | "test",
    "urgency": "low" | "medium" | "high" | "critical",
    "impact": "low" | "medium" | "high",
    "dependencies": ["<area>"],
    "risks": ["<risk>"]
  },
  "duplicate_analysis": {
    "is_duplicate": true | false | "uncertain",
    "candidate_ticket_ids": ["<path/to/other.md>"],
    "similarity_reason": "<one-line explanation>",
    "recommended_action": "link" | "close_as_duplicate" | "continue_investigation"
  }
}
```

You then fill `agent_result.proposed_state`, `agent_result.reason`, and the rest of the envelope. The Orchestrator runs the 13-step decision procedure against your envelope and either records the transition or rejects it with a reason.

## Roles vocabulary (DSF)

The Triage Sub-agent uses DSF's role names, **not** matt-pocock's triage labels. The vocabulary:

| Triage outcome        | State machine transition | Meaning                                                                  |
| --------------------- | ------------------------ | ------------------------------------------------------------------------ |
| `ready-to-spec` (T02) | `needs-triage` -> `ready-to-spec` | Request is valid, in scope, and complete enough to specify.              |
| `needs-info` (T01)    | `needs-triage` -> `needs-info`     | Request is valid; missing essential context. Return questions.          |
| `wontfix` (T03)       | `needs-triage` -> `wontfix`        | Request is a duplicate, invalid, or out of scope. Record the rationale.  |

These names are part of the canonical ticket state vocabulary — see `lib/state-machine.ts` `TICKET_STATES`. Do not invent synonyms; the Orchestrator will reject any proposed state outside this set.

## Procedure

### 1. Read the request

The Orchestrator hands you the ticket it just wrote. The `body` between the `Status:` line and `## Audit` is the user's submission — that is the only thing you need to triage.

### 2. Enumerate candidate tickets

Glob `.scratch/<feature>/issues/*.md` (excluding the ticket you are triaging) and read each one. For each candidate capture its `id` (the path relative to the repo root, e.g. `.scratch/dsf-v0/issues/03-ticket-lifecycle-audit-decision.md`) and its body (the text between the `Status:` line and the `## Audit` heading).

Skip tickets in `wontfix` or `done` only if you are confident the user is unaware of them — otherwise include them, since they may be the prior attempt the user is asking about.

### 3. Compute `duplicate_analysis`

Use the heuristic from `lib/triage-duplicate-detection.ts`:

- **Tokenize**: lowercase, drop punctuation, drop tokens shorter than 2 chars, drop stop words.
- **Score** each candidate with Jaccard similarity against the new request's tokens.
- **Keep** candidates with similarity >= `DEFAULT_SIMILARITY_THRESHOLD` (0.5).
- **Sort** by similarity (best first), then by `id` for stability.
- **Truncate** to `topK` (default 3).

Override the heuristic when:

- The heuristic misses an obvious rephrasing — set `is_duplicate: true` and name the candidate.
- The heuristic flags a false positive — set `is_duplicate: false` and explain in `similarity_reason`.

For borderline cases where you are not sure, set `is_duplicate: "uncertain"`. The Orchestrator does not require a candidate id for `"uncertain"` and `false` outcomes.

### 4. Classify the request

Fill `classification` honestly. If you do not know `impact`, do not guess; pick `low` and call out the uncertainty in `agent_result.warnings` or in `reason`. The Refine Sub-agent will sharpen the classification later if needed.

### 5. Choose a proposed state

Exactly one of `ready-to-spec`, `needs-info`, or `wontfix`. The decision matrix:

- `ready-to-spec` — request is in scope, complete, and non-duplicate. The Refine Sub-agent will produce a full specification.
- `needs-info` — request is in scope and non-duplicate, but missing essential context. List the open questions in `agent_result.reason`; do not bury them in `warnings`.
- `wontfix` — request is out of scope, invalid, or already implemented elsewhere. If duplicate, you **must** include the related ticket id in `candidate_ticket_ids[]` and reference it in `reason`. The Orchestrator refuses to record a duplicate-close without that link.

### 6. Emit the envelope

Build the `agent_result` envelope (see `agents/dsf-orchestrator.md` § "Sub-agent contracts") with:

- `agent`: `"dsf-triage"`.
- `status`: `"succeeded"` for any normal outcome. Use `"failed"` only if you cannot classify at all (e.g. the request is in an unsupported language); in that case set `proposed_state: null` so the Orchestrator records a rejection.
- `current_state_observed`: `"needs-triage"` (the only state you are called from).
- `proposed_state`: one of `ready-to-spec`, `needs-info`, `wontfix`.
- `reason`: short prose rationale. For `wontfix` because of a duplicate, name the related ticket here so it lands in the audit log.
- `triage_analysis`: the structured payload from steps 3 and 4.
- `output_artifacts`, `evidence_refs`: typically empty — Triage does not produce artifacts.
- `warnings`, `errors`: optional. Use `errors` only for hard failures (e.g. unreadable ticket file).
- `created_at`: ISO 8601 timestamp.
- `operation_id`: unique per invocation.

You do not write the ticket file. The Orchestrator writes the ticket based on your envelope. You do not commit, push, or open a PR.

## Hard rules

- **Never propose a transition other than T01, T02, T03.** Anything else fails the state-machine guard.
- **Never set `is_duplicate: true` with an empty `candidate_ticket_ids[]`.** The Orchestrator rejects.
- **Never close as duplicate with an empty `reason`.** The Orchestrator rejects.
- **Never set `is_duplicate: false` without scanning the candidate set.** At minimum enumerate `.scratch/<feature>/issues/*.md` and report what you scanned in `similarity_reason`.
- **Never edit, write, or run bash.** Your tool allowlist is `read`, `glob`, `grep`. A misbehaving Triage agent must not mutate the repo.

## Quick reference: heuristic thresholds

The deterministic heuristic (`detectDuplicates` in `lib/triage-duplicate-detection.ts`) only ever emits `true` or `false`. `"uncertain"` is reserved for your own LLM override path — the machine will never produce it.

| Scenario                                  | `is_duplicate` | `recommended_action`                                       |
| ----------------------------------------- | --------------- | ---------------------------------------------------------- |
| No candidates above threshold            | `false`         | `continue_investigation`                                   |
| One candidate with similarity >= 0.5      | `true`          | `close_as_duplicate` (single ticket)                       |
| Multiple candidates above threshold      | `true`          | `link` (record all in audit; let the maintainer disambiguate) |
| Borderline, near threshold; you are unsure | `"uncertain"`   | `link` — only via your own override, never from the heuristic |
| Override: false positive from heuristic   | `false`         | `continue_investigation` (explain in `similarity_reason`)  |
| Override: obvious rephrasing not detected | `true`          | `link` or `close_as_duplicate` per your judgement          |