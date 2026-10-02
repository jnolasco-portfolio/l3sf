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

## DSF context

- **Vocabulary**: use `GLOSSARY.md` terms verbatim. If a new term crystallises during a round, surface it; `dsf-domain-modeling` writes it.
- **ADRs**: when a decision meets the three-criteria test (hard to reverse, surprising without context, real trade-off), surface it as an ADR candidate; `dsf-domain-modeling` drafts it under `docs/adr/`.
- **Prohibited from `dsf-triage`**: never invoked from triage (matches `skills/dsf-triage/SKILL.md`'s rule). Triage routes complex requests to `ready-to-spec`; the Refine flow sharpens them.

## Reference docs

- `GLOSSARY.md` — domain vocabulary.
- `docs/adr/` — existing decisions; check before proposing conflicting ones.
- `docs/agents/issue-tracker.md` — tracker context for ticket-shaped discussions.
- `skills/dsf-triage/SKILL.md` — the prohibition on grilling from triage.
- `skills/dsf-domain-modeling/SKILL.md` — the skill that records resolved terms.
