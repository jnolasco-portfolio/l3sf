# Bug report — qa-e2e-l3sf Phase B routes planned tickets through upstream `/to-spec` instead of L3SF fork

**Found at:** Phase B of qa-e2e-l3sf E2E sweep (skill: `~/.agents/skills/qa-e2e-l3sf/SKILL.md`)

**Symptom:** Phase B step 2 says "Run **upstream** `/to-spec` against [the raw spec]". The upstream `/to-spec` skill (matt-pocock/skills) does NOT produce `.scratch/<feature>/spec.md` with the 18-section L3SF template, does NOT auto-invoke `l3sf-refine`, and does not write the durable spec needed by `/l3sf-to-tickets`. The subsequent step 3 then produces tickets that carry a `## Spec` block (7 stub sections) — but the L3SF fork's `/l3sf-to-tickets` template per ADR-0018 uses **source-pointer-lift** (`**Source:** .scratch/<feature>/spec.md`) and carries **no inline `## Spec` block**. Tickets produced by the upstream `/to-tickets` skill carry `Status: ready-for-agent` (not L3SF `Status: needs-triage`), and the whole pipeline silently fails to produce the expected artifact chain.

**Expected:** Phase B should produce:
1. `.scratch/<feature>/spec.md` — the durable 18-section spec, written by `/l3sf-to-spec` which auto-invokes `l3sf-refine` per ADR-0020.
2. `.scratch/<feature>/issues/<NN>-*.md` — tickets with `Status: needs-triage`, `**Source:** .scratch/<feature>/spec.md` (ADR-0018 source-pointer-lift), an AC checklist lifted from `spec.md ## Testable Acceptance Criteria`, and `## Audit`. No inline `## Spec` block.

**Observed:** Phase B produces:
1. A 7-section spec from upstream `/to-spec` (wrong template, no auto-chain).
2. Tickets with `## Spec` block (7 stubs) and `Status: needs-triage`, but the `**Source:**` field is either missing or points at the wrong file — causing refine's T07 gate to fire with reason "ticket has no source content to lift" even though a spec was written.

**Reproducer:**

```sh
export L3SF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
rm -rf .scratch && mkdir -p .scratch
# Phase B step 2 (broken): upstream /to-spec — does not produce 18-section spec.md
l3sf to-spec --feature=todo-app 2>&1 || true
# Phase B step 3 (broken): L3SF /to-tickets reads a spec it doesn't understand
l3sf to-tickets --feature=todo-app 2>&1 || true
# What actually lands: either no spec.md, or a 7-section spec.md; tickets
# lack the correct **Source:** field for source-pointer-lift.
```

**Suggested fix:** In `~/.agents/skills/qa-e2e-l3sf/SKILL.md`:

- **Phase B step 2**: Replace "Run **upstream** `/to-spec`" with "Run **L3SF fork** `/l3sf-to-spec` (writes `intent.md`, auto-chains `l3sf-refine` to produce durable `spec.md` per ADR-0020)."
- **Phase B step 3**: Replace "with `## Spec` block (7 stub sections…)" with "with `**Source:** .scratch/<feature>/spec.md` (ADR-0018 source-pointer-lift), an AC checklist lifted from `spec.md ## Testable Acceptance Criteria`, and `## Audit`. No inline `## Spec` block — refine lifts at lift time."
- **Recent L3SF changes** (line 16): Change "15 spec.md sections" to "18 spec.md sections" (SPEC_ELEMENTS has 18 entries; ADR-0016 is titled "18-section spec template").
- **Recent L3SF changes** (line 17): Change "Tickets from `l3sf-to-spec` and `l3sf-to-tickets` both publish source content" to "Tickets from `/l3sf-to-tickets` (L3SF fork) carry `**Source:** spec.md` and clear the gate by construction; `/l3sf-to-spec` produces a durable spec, and hand-written tickets may lack source content and land at T07."
- **Line 19**: Change "The 15-element contract surface (`SPEC_ELEMENTS`)" to "The 18-element contract surface (`SPEC_ELEMENTS`)."
- **Line 240**: Replace hard-coded `.scratch/l3sf-e2e-audit-2026-09-19/issues/` with `<BENCHMARK_DIR>/issues/` placeholder.
- **Lines 286-299**: Rename "Skill" table header to "Sub-agent role" with notes that these are Engine-dispatched, not standalone invokable skills.

**Severity:** Blocker — the entire Phase B planned-tickets pipeline is mis-routed; every QA sweep using this skill produces wrong artifacts.

**Status:** Fixed in commit `nnn` (pending). The fix changes 7 lines in `qa-e2e-l3sf/SKILL.md` as described in the suggested fix section above.