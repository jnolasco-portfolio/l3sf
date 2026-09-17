# 04: Add content-contract guard test for the vendored triage skill

**What to build:** A single automated check (`npm test`) that pins the vendored triage skill's document to its contract, so that drift back to legacy vocabulary or a grilling step is a red build, not a review comment. The test asserts on the skill's content as the external behaviour of this slice.

**Blocked by:** 03 (asserts on the SKILL.md written there)

**Status:** ready-to-implement

- [ ] `tests/triage-dev-skill.test.ts` (node:test via `tsx`, matching `tests/triage-labels.test.ts` style) reads the vendored `triage` SKILL.md and asserts the set of states the skill proposes is a subset of `TICKET_STATES` from the canonical state list
- [ ] Asserts `ready-for-agent` and `ready-for-human` do not appear as applied labels
- [ ] Asserts the skill does not reference invoking the grilling or domain-modeling skills
- [ ] Asserts the `.scratch/out-of-scope/` knowledge base location is mentioned in the skill
- [ ] Tests only the documented contract — never prose, formatting, or style — consistent with the doc-contract tests already in the suite
- [ ] `npm test` passes with the new test, and stays red if a legacy label or grilling step is reintroduced into the skill