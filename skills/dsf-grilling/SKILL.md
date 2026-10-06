---
name: dsf-grilling
description: "Grill the user relentlessly about a plan, decision, or idea to sharpen the design tree. Each round asks the whole frontier at once with numbered questions and a recommended answer per question. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases. Driven by `dsf-grill-with-docs` (which pairs this skill with `dsf-domain-modeling`) and invocable standalone."
---

# Grilling

**Provenance:** a vendored, modified fork of matt-pocock's `grilling` skill (upstream https://github.com/mattpocock/skills), customized for the Dark Software Factory (DSF): the skill never writes `GLOSSARY.md` or ADRs directly — when a term resolves, the user invokes `/dsf-domain-modeling` to record it, or `dsf-grill-with-docs` orchestrates the write inline. Not invoked from `dsf-triage` (matches the existing prohibition in `skills/dsf-triage/SKILL.md`). Not kept in sync with upstream; treat local edits as the source of truth.

Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the user's answers before the next round.

Format a round like so:

```
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>

---

❓ **Q2** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>
```

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent to find it; don't ask the user for anything you could look up yourself. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now. The _decisions_ are the user's: put each to them and wait.

The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.

## Post-shared-understanding handoff

When the user confirms shared understanding, the next step is `/dsf-to-spec`. Following the upstream `to-spec` pattern, it produces a spec from the current conversation without an interview. In DSF, the spec is published inline under `## Spec` in a ticket at `Status: needs-triage` (per ADR-0016). The ticket is the carrier; the spec is the deliverable.

- **Immediate next step**: `/dsf-to-spec` — writes a ticket at `.scratch/<feature>/issues/<NN>-<slug>.md` with the 18 sections inline under `## Spec`. No `spec.md` file is written by this skill.
- **Downstream**: triage classifies the ticket. `dsf-refine` (on a `ready-to-spec` ticket) later lifts the inline spec into `.scratch/<feature>/spec.md`. Use that path; do not invent `docs/spec.md` (it is the DSF Engine's own product spec, unrelated to ticket flow).
- **Multi-slice work**: `/dsf-to-tickets` runs after `/dsf-to-spec` to slice the inline spec into vertical-slice tickets with blocking edges. Each sliced ticket carries a `**Source:**` field pointing at the parent spec (ADR-0018) so `dsf-refine` can lift content during the refine phase.
- **Do not recommend `/dsf-refine` here.** `dsf-refine` operates on `ready-to-spec` tickets to lift content into durable `spec.md`; it is not a post-grilling entry point.

## DSF context

- **Vocabulary**: use `GLOSSARY.md` terms verbatim. If a new term crystallises during a round, surface it; `dsf-domain-modeling` writes it.
- **ADRs**: when a decision meets the three-criteria test (hard to reverse, surprising without context, real trade-off), surface it as an ADR candidate; `dsf-domain-modeling` drafts it under `docs/adr/`.
- **Prohibited from `dsf-triage`**: never invoked from triage (matches `skills/dsf-triage/SKILL.md`'s rule). Triage routes complex requests to `ready-to-spec`; the post-triage Refine flow takes over from there.

## Reference docs

- `GLOSSARY.md` — domain vocabulary.
- `docs/adr/` — existing decisions; check before proposing conflicting ones.
- `docs/agents/issue-tracker.md` — tracker context for ticket-shaped discussions.
- `skills/dsf-triage/SKILL.md` — the prohibition on grilling from triage.
- `skills/dsf-domain-modeling/SKILL.md` — the skill that records resolved terms.
