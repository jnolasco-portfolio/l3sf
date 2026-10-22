# The implement prompt states every rule once

**Status:** ready-for-agent

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (Phase 5), found while reading the prompt after run 3

**Blocked by:** None

**What to build:** `lib/engine/langgraph/prompts/dsf-implement.md` is re-sent on every dispatch step. It shipped at 28,634 bytes and stated most of its rules two to four times: the one-commit rule in the Procedure, the Hard rules, the Envelope rules, the Per-call directive and again at the end of the directive; the three analysis states in the Hard rules, the Envelope rules and the Corrective prompt; the ponytail rungs in the Procedure and in a section of their own; the tool list, then the per-tool guidance, then the tool list again. Cut it to what the model cannot be prevented from doing and to what is stated once.

**Live evidence (2026-10-22):** 28,634 bytes, 159 lines, and a false claim at line 129 — "The canonical tool allowlist (10 tools, bound by `skills/dsf-implement/tools-bind.ts`)" — while the sentence above it enumerated fifteen. The prompt asserted a fact about the tool surface that is not true. That is the same class as `corridor-2026-10-22/05` and `/12`: prose describing a state the codebase does not have.

**What was cut, and why each cut is safe:**

1. `## Reference` — nine pointers to files the role never opens (GLOSSARY, the analysis module, the schemas, the skill registry, the subgraph, three ADRs, the issue tracker). The rules they point at are stated inline. The one surviving reference (`GLOSSARY.md`) moves to Preconditions.
2. `## Ponytail ladder` — the six rungs were already in Procedure step 2; the section added provenance for maintainers. The provenance is now one parenthetical in the step.
3. `## Boundary with Refine` — repeated Procedure step 1.
4. `## Output contract` — repeated the Envelope rules' frame pins and listed fields the schema owns.
5. The Preconditions paragraph — kept, minus the false tool count.
6. The Corrective prompt — now the delta (re-emit the same envelope, same state, no fences), not a third full statement of the three states.
7. The Inputs bullets — the `ticket_path` audit-history rule keeps every pinned sentence; the kill line and the version-pin line are stated once.
8. The per-tool guidance is stated once, in the Per-call directive, where the model acts on it.

**Acceptance criteria:**

1. Every rule the prompt carried before is still carried. The 84 pins in `tests/agent-frontmatter-audit.test.ts`, `tests/prompts/runtime-skills.test.ts`, `tests/v1.3-glossary-cutover.test.ts`, `tests/adr-0011-refs.test.ts` and `tests/scripts/harness-ab.test.ts` pass **unchanged** — no pin was loosened, deleted, or rewritten to fit the new prose.
2. The commit artifact row's shape is still stated exactly twice (the Envelope rules and step 6), and nowhere else.
3. The three analysis states are stated once, and the no-changes rule once.
4. The false tool count is gone; no replacement count is introduced (the surface is the schema's, not prose's).
5. The role's own rule set is unchanged: T11 or T12 only, one commit, the exact-commit pin, CI green, scope change stops at T12, library grounding before code.
6. The harness A/B's first semantic adaptation matches the sentence that now carries it, so the opencode arm still gets the shell's real semantics and the adaptation is not dead code.
7. Measured on a real dispatch: step-0 input tokens and wall time, reported as a delta against run 3's 16,675 tokens and roughly 400 s. The number is the evidence; a forecast is not.
8. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Measured:**

- bytes: 28,634 -> 18,663 (-9,971, -34.8%)
- `npm test`: 1995 tests, 1995 pass, 0 fail
- `npx tsc --noEmit`: zero errors

**Known limitations (stated, not fixed here):**

- **Bytes are not tokens, and tokens are not seconds.** The prompt is roughly 43% of step-0 input on the measured route (16,675 tokens). The saving on wall time is a guess until a dispatch is measured; the route's prefill speed is unknown and the output tokens dominate the slow steps.
- **The other seven role prompts are untouched.** `dsf-refine.md` is 18,837 bytes and carries the same duplication pattern. Cutting them is the same change applied seven more times, and it is not in this ticket.
- **The cut deleted maintainer-facing pointers.** Provenance for the ponytail ladder survives as one parenthetical; the ADR list does not survive at all. A reader who wants the rationale now reads the ticket, not the prompt — which is where maintainer material belongs, because the prompt is paid for on every step.
