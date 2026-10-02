---
name: dsf-domain-modeling
description: "Build and sharpen a project's domain model. Use when discussing codebase terminology, surfacing a contradiction with `GLOSSARY.md`, deciding whether a decision deserves an ADR, or when `dsf-grilling` resolves a term. The skill surfaces findings only — it never writes `GLOSSARY.md` or ADRs in DSF."
---

# Domain Modeling

**Provenance:** a vendored, modified fork of matt-pocock's `domain-modeling` skill (upstream https://github.com/mattpocock/skills), customized for the Dark Software Factory (DSF): the skill never writes `GLOSSARY.md` or ADRs — drift findings surface to the user; durable updates go through `dsf-refine` or hand-edit. The format files (`GLOSSARY-FORMAT.md`, `ADR-FORMAT.md`) are vendored verbatim from upstream per A-verbatim. Not kept in sync with upstream; treat local edits as the source of truth.

Actively build and sharpen the project's domain model as you design. This is the *active* discipline: challenging terms, inventing edge-case scenarios, and surfacing findings about the glossary and decisions the moment they crystallise. (Merely *reading* `GLOSSARY.md` for vocabulary is not this skill: that's a one-line habit any skill can do. This skill is for when you're surfacing changes to the model, not just consuming it.)

## File structure

Most repos have a single context:

```
/
├── GLOSSARY.md
├── docs/
│   └── adr/
│       ├── 0001-event-sourced-orders.md
│       └── 0002-postgres-for-write-model.md
└── src/
```

If a `GLOSSARY-MAP.md` exists at the root, the repo has multiple contexts. The map points to where each one lives:

```
/
├── GLOSSARY-MAP.md
├── docs/
│   └── adr/                          ← system-wide decisions
├── src/
│   ├── ordering/
│   │   ├── GLOSSARY.md
│   │   └── docs/adr/                 ← context-specific decisions
│   └── billing/
│       ├── GLOSSARY.md
│       └── docs/adr/
```

In DSF, the single-context layout is the default per `docs/agents/domain.md`. The skill respects existing structure when present (auto-detect) and falls back to the upstream flat-list shape when absent.

## DSF protocol — drift, not writes

The upstream skill updates `GLOSSARY.md` inline as terms resolve. The DSF fork **never writes `GLOSSARY.md`** — it surfaces findings only. Rationale:

- DSF's `GLOSSARY.md` carries canonical terms (e.g. `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`) per `skills/dsf-refine/SKILL.md:14`. Modifying them silently from a conversation undermines the contract downstream roles rely on.
- DSF's `dsf-triage` is explicitly prohibited from editing `GLOSSARY.md` or ADRs (`skills/dsf-triage/SKILL.md`). The `domain-modeling` skill follows the same prohibition.
- `dsf-refine` is the canonical writer — it creates `GLOSSARY.md` lazily when terms resolve during the refinement gate. Hand-edits and `domain-modeling` writes compete with that flow.

When this skill finds drift, it surfaces a finding; the user decides whether to hand-edit, run `dsf-refine`, or live with the gap. Drift findings are the value the skill delivers in DSF — not the writes.

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with the existing language in `GLOSSARY.md`, surface the contradiction. "Your glossary defines 'cancellation' as X, but you seem to mean Y. Which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account': do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code cancels entire Orders, but you just said partial cancellation is possible. Which is right?"

### Surface GLOSSARY.md drift findings (DSF protocol)

When a term resolves during the session, surface a finding rather than writing the entry:

> **Finding**: New term `Cancellation` resolves to "the act of voiding an order before fulfilment". It does not yet appear in `GLOSSARY.md`.
>
> **Suggested action**: hand-edit `GLOSSARY.md` (preferred for canonical terms), or run `dsf-refine` against the feature ticket that surfaced this.

Format findings as a numbered list when several land at once. Never append to `GLOSSARY.md` from this skill.

### Offer ADR candidates sparingly (DSF protocol)

When a decision meets all three criteria, surface an ADR candidate; the user drafts the file under `docs/adr/`:

1. **Hard to reverse**: the cost of changing your mind later is meaningful.
2. **Surprising without context**: a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons.

Format the candidate as: "ADR candidate: <title>. <one-line context>. <one-line rationale>. Suggested filename: `docs/adr/<NNNN>-<slug>.md` (numbering continues from the highest existing ADR)."

Never write the ADR file from this skill — the user drafts it.

### Section organization

When `GLOSSARY.md` already has section headings (e.g. `## Core entities`, `## Workflow concepts`), respect them: surface the suggested section for each new term. When no sections exist, fall back to a flat list per upstream.

## Reference docs

- `GLOSSARY.md` — the existing canonical glossary; read before any term resolution.
- `docs/adr/` — existing decisions; check before proposing conflicting ones.
- `docs/agents/domain.md` — DSF's domain-doc consumer rules.
- `skills/dsf-refine/SKILL.md` — the canonical writer of `GLOSSARY.md`.
- `skills/dsf-triage/SKILL.md` — the prohibition on editing `GLOSSARY.md` from triage (extended to this skill).
- `skills/dsf-grilling/SKILL.md` — the upstream caller (via `dsf-grill-with-docs`).
- `GLOSSARY-FORMAT.md` (in this skill's folder) — vendored verbatim from upstream.
- `ADR-FORMAT.md` (in this skill's folder) — vendored verbatim from upstream.
