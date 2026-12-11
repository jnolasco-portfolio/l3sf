---
status: proposed
---

# `l3sf-verify` role card surfaces the policy invariants the SKILL enforces

The `l3sf-verify` role card is a 7-line pointer; the SKILL is 139 lines of procedure. The split is right (LLM-driven role, procedural depth in the SKILL) but the role card hides the policy surface from doc-only reviewers. Same treatment as ADR-0023 (`l3sf-ci`): surface the policies the procedure enforces, point at the SKILL section that owns each, and name the coupling rule.

## Decision

### Role card = pointer + glossary + policy surface

`agents/l3sf-verify.md` stays a role card. The new additions are a **Glossary** (T11, T20/T21/T23, `## Audit`) so a local LLM or doc-only reviewer has the term anchors in one place, a **Policy invariants** section that names each policy and the SKILL section that owns it, and an **Anti-patterns** list that pre-empts the common verifier mistakes (`passed` from a test file existing, `blocked` from a wrong assertion, invented `commit_sha`).

### SKILL gains three additions, no restructure

The 139-line SKILL is already well-structured. Three additions only:

1. A result-derivation table in the Output contract (the prose rule is hard to parse for a local LLM).
2. A "Verification method" section framing the UI / API / Rules split, with an honest "UI evidence is not yet supported" note.
3. A worked example showing the derivation from criterion mix to result.

### Coupling rule

Any future verifier policy change must update both the role card bullet and the named SKILL section in the same commit.

## Gaps

- **Visual-evidence surface** (F1 from the side-by-side): screenshots, videos, console observation, network observation. The verifier runs commands and inspects artifacts today. A future ticket will add the tool surface (`playwright_*` and `chrome_devtools_*` tools), the envelope field (`evidence_pack` on `VerificationAnalysis`), the spec template section (`## Validation walkthrough`), and the SKILL UI procedure.

## Supersedes

None. The earlier `l3sf-verify.md` (7 lines) was a pointer; this ADR records the decision to keep the pointer shape and surface the policies inline.
