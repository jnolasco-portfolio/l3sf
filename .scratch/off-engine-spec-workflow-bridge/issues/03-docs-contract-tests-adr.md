# 03: Docs, contract tests, and ADR

**What to build:** A new ADR `docs/adr/0028-off-engine-spec-workflow-bridge.md` records the design decision (parallel off-engine path, third tool set, two tools, no audit log, no state machine change, no precondition relaxation). The ADR follows the template of `0020-spec-md-rename-auto-chain-fast-forward.md` and `0026-llama-cpp-primary-inference-runtime.md`, and lists the considered alternatives (the full-bridge option that re-hosts `skill_run`, and the "no chain skills in target repos" option that abandons the workflow). `docs/agents/off-engine-skill-contract.md` gains a "Spec workflow tool" section explaining the new `dsf_refine` and `dsf_to_tickets` tools, the three-set partition, the chain-skill refusal preservation, and the relationship between the bridge and the engine. `tests/skills/off-engine-guard.test.ts` gains: a regression pin asserting the four chain skills still refuse the auto-chain off-engine, and a new assertion that the bridge's `tools/list` response includes `dsf_refine` and `dsf_to_tickets`. `AGENTS.md` gains a one-line pointer to ADR-0028 in the "Off-Engine skill contract" section. From the user's perspective: the design is documented; the contract tests catch any drift that would silently re-introduce the off-engine silent-degradation bug.

**Source:** /home/jnolasco/.opencode/plan/off-engine-spec-workflow-bridge.md
**Source spec:** .scratch/off-engine-spec-workflow-bridge/spec.md
**Research:** context7=0, web_search=0, anchors=docs/adr/0001-distribution-copy-paste.md, docs/adr/0017-research-phase-sub-skill.md, docs/adr/0018-thin-ticket-source-pointer.md, docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md, docs/agents/off-engine-skill-contract.md, tests/skills/off-engine-guard.test.ts, .scratch/qa-e2e-2026-10-11/bug-reports/01-engine-tool-surface-missing-off-engine.md
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0001, ADR-0017, ADR-0018, ADR-0020
**Blocked by:** 01, 02 (the docs and contract tests reference the tool bodies; both must be on `main` so the doc references are accurate)

Status: needs-triage

- [ ] New ADR `docs/adr/0028-off-engine-spec-workflow-bridge.md` with standard frontmatter (`status: accepted`).
- [ ] The ADR's "Context" section names the off-engine friction (chain-skill refusal, CLI detour) and the silent-degradation bug from `.scratch/qa-e2e-2026-10-11/bug-reports/01-engine-tool-surface-missing-off-engine.md`.
- [ ] The ADR's "Decision" section names the third tool set, the two tools, the no-audit-log choice, the no-state-machine-change invariant, the no-precondition-relaxation invariant, and the chain-skill-refusal preservation.
- [ ] The ADR's "Considered options" section enumerates the rejected alternatives: full-bridge (re-hosts `skill_run`; re-introduces the original bug), no-chain-skills-in-target-repos (abandons the workflow), and the lazy-daemon long-running-engine option (separate, larger effort).
- [ ] The ADR's "Consequences" section names: the chain-skill refusal is preserved, the bridge gains a new contract test, the bridge does not transition state, the target-local audit log is a follow-up.
- [ ] `docs/agents/off-engine-skill-contract.md` gains a "Spec workflow tool" section explaining the new tools, the three-set partition, the chain-skill refusal preservation, and the relationship to the engine.
- [ ] The off-engine contract doc preserves the "bridge is compatible with the precondition guard, not a replacement" line and updates it to acknowledge the bridge does more (it writes `spec.md`).
- [ ] `tests/skills/off-engine-guard.test.ts` adds a regression pin asserting the four chain skills still refuse the auto-chain off-engine (existing tests stay; this is a contract pin).
- [ ] `tests/skills/off-engine-guard.test.ts` adds an assertion that the bridge's `tools/list` response (via `lib/mcp/server.ts:handleToolsList` with stub seam overrides) includes `dsf_refine` and `dsf_to_tickets`.
- [ ] `AGENTS.md` gains a one-line pointer to ADR-0028 in the "Off-Engine skill contract" section, mirroring the existing pointer to ADR-0020.
- [ ] `rg -n 'dsf_refine|dsf_to_tickets|SPEC_WORKFLOW_TOOL_NAMES' lib/mcp tests/mcp docs/adr/0028-*.md docs/agents/off-engine-skill-contract.md` returns the expected hits.
- [ ] `pnpm test` passes including the new contract tests, the new spec-workflow unit tests, the new bridge integration tests, and the existing off-engine-guard tests.

## Audit
