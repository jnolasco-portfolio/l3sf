---
name: l3sf-grilling
description: "Grill the user relentlessly about a plan, decision, or idea to sharpen the design tree. Each round asks the whole frontier at once with numbered questions and a recommended answer per question. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases. Driven by `l3sf-grill-with-docs` (which pairs this skill with `l3sf-domain-modeling`) and invocable standalone."
---

# Grilling

**Provenance:** a vendored, modified fork of mattpocock's `grilling` skill (upstream https://github.com/mattpocock/skills), customized for the Local LLM Software Factory (L3SF): the skill never writes `GLOSSARY.md` or ADRs directly — when a term resolves, the user invokes `/l3sf-domain-modeling` to record it, or `l3sf-grill-with-docs` orchestrates the write inline. Not invoked from `l3sf-triage` (matches the existing prohibition in `skills/l3sf-triage/SKILL.md`). Not kept in sync with upstream; treat local edits as the source of truth.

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

When the user confirms shared understanding, the next step is `/l3sf-to-spec`. Following the upstream `to-spec` pattern, it produces a spec from the current conversation without an interview. In L3SF, the spec is written directly to `.scratch/<feature>/spec.md` (per ADR-0016). The file is the brief; no ticket, no `Status:` line, no `## Audit` block.

- **Immediate next step**: `/l3sf-to-spec` — writes a spec file at `.scratch/<feature>/spec.md` with the 18-section template (ADR-0016) and frontmatter (`spec_version`, `acceptance_criteria_version`). No ticket is created; the skill creates the feature directory if it doesn't exist.
- **Downstream**: `/l3sf-to-tickets` reads spec.md and writes sibling tickets under `.scratch/<feature>/issues/<NN>-<slug>.md`, each carrying `**Source:** .scratch/<feature>/spec.md` (per ADR-0018). Triage classifies the tickets; `l3sf-refine` (on a `ready-to-spec` ticket) lifts per-ticket content into the durable form via the source-pointer path.
- **Do not recommend `/l3sf-refine` here.** It operates on `ready-to-spec` tickets, not on spec.md.
- **Do not invent `docs/spec.md`.** It is the L3SF Engine's own product spec, unrelated to this flow. The durable spec here is `.scratch/<feature>/spec.md` (written by `l3sf-to-spec`, refined by `l3sf-refine`).

## L3SF context

- **Vocabulary**: use `GLOSSARY.md` terms verbatim. If a new term crystallises during a round, surface it; `l3sf-domain-modeling` writes it.
- **ADRs**: when a decision meets the three-criteria test (hard to reverse, surprising without context, real trade-off), surface it as an ADR candidate; `l3sf-domain-modeling` drafts it under `docs/adr/`.
- **Prohibited from `l3sf-triage`**: never invoked from triage (matches `skills/l3sf-triage/SKILL.md`'s rule). Triage routes complex requests to `ready-to-spec`; the post-triage Refine flow takes over from there.

## Reference docs

- `GLOSSARY.md` — domain vocabulary.
- `docs/adr/` — existing decisions; check before proposing conflicting ones.
- `docs/agents/issue-tracker.md` — tracker context for ticket-shaped discussions.
- `skills/l3sf-triage/SKILL.md` — the prohibition on grilling from triage.
- `skills/l3sf-domain-modeling/SKILL.md` — the skill that records resolved terms.
