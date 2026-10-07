# 02: Add self-assessment block to Refine analysis output

**What to build:** The Refine Sub-agent's analysis output gains a self-assessment block. When the Refine flow completes, the durable `spec.md` (or the analysis envelope, per the seam) carries a structured block the agent emits: scope status (in-scope / out-of-scope / scope-change-required), AC coverage (complete / partial / missing), referenced ADRs (list of ADR numbers), glossary terms used (list of terms from `GLOSSARY.md`), and a risk count with the named risks. T08 will read this block in ticket 03 to decide whether `auto_approve_spec: true` is honored. From the user's perspective: every spec produced by Refine now carries a self-assessment that names what the agent considered in-scope, what ADRs it cross-referenced, and what risks it flagged — visible without re-reading the spec body.

**Source:** /home/jnolasco/.opencode/plan/auto-merge-and-auto-approve.md
**Research:** context7=0, web_search=0, anchors=lib/engine/envelope_impl/schemas.ts (RefineAnalysisSchema), lib/refine-analysis.ts, skills/dsf-refine/SKILL.md
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0005, ADR-0013, ADR-0014, ADR-0016, ADR-0018, ADR-0025
**Blocked by:** None (can start immediately)

Status: needs-triage

- [ ] `RefineAnalysisSchema` in `lib/engine/envelope_impl/schemas.ts` gains a `self_assessment` object with: `scope` (enum), `ac_coverage` (enum), `adr_refs` (array of strings), `glossary_terms` (array of strings), `risks` (array of strings), `risk_count` (number).
- [ ] `skills/dsf-refine/SKILL.md` instructs the Refine Sub-agent to emit the self-assessment block as part of T06's output, with explicit rules for each field (when scope is "out-of-scope", when ac_coverage is "missing", etc.).
- [ ] A "clean" self-assessment is a precondition documented in the skill: scope in-scope, ac_coverage complete, risk_count below a documented threshold. The threshold lives in the skill (or a constant the implementer lifts) — open item.
- [ ] Tests cover: self-assessment block parses, the clean/dirty classification works, the Refine skill's prompt contains the new emit rule.
- [ ] Existing Refine consumers that ignore unknown fields still work; consumers that validate strictly pass after the schema update.

## Audit
