# Research never sees its role prompt: the skill bridge replaces it

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/18` — the skill bridge now composes the research role prompt with the invocation instead of replacing it.


**Source:** four standalone research probes on 2026-10-22, after `l3sf-research.md` carried a corrective section

**Blocked by:** None

**What to build:** Compose the research role prompt with the skill invocation instead of letting the invocation replace it, so the role's procedure, hard rules, output contract and corrective section are actually in the prompt the model reads.

**The defect.** Three lines, each correct in isolation:

1. `lib/engine/dispatch.ts:254` — `renderPrompt`: `input.prompt !== undefined ? input.prompt : readRolePrompt(input.role, cwd, l3sfHome)`. A supplied prompt is a **replacement** for the role prompt file. The comment explains why: the planner has no bundled role prompt and passes its own.
2. `lib/engine/langgraph/skill-executors.ts:88-92` — `adaptSkillToSubgraph` always passes `prompt: renderSkillPrompt(role, input, ctx)`, i.e. `- ticket_path: …\n- current_state: …\n\nSkill invocation input (role 'research'):\n{…}`.
3. `lib/engine/langgraph/subgraphs/research.ts` — `parseRolePromptSections(state.prompt)` then feeds `sections.system` as instructions and `sections.user ?? sections.system` as the user prompt.

Research is reached only through `skill_run('l3sf-research', …)` (refine step 4 is the only `skill_run` call site in the pipeline), so on the on-engine path its `state.prompt` is the invocation text alone: `sections.system` is the invocation, `sections.user` is `undefined`, `sections.corrective` is `undefined`. `lib/engine/langgraph/prompts/l3sf-research.md` — procedure, hard rules, output contract, corrective section — never reaches the model.

**Live proof (2026-10-22).** After tickets 16 and 17 landed (prompt says `adr_compliance: []`, corrective section present), two fresh probe runs both failed with:

```
ENVELOPE_PARSE_FAILED — envelope parse failed with no corrective round: … schema issues: adr_compliance.0.adr_id: Invalid string: must match pattern /^ADR-\d{4}$/
```

"No corrective round" is the parser reporting `correctivePrompt === undefined`. The corrective section exists in the file and cannot be reached, which is only possible if the file is not the prompt. The two runs also wrote `adr_id: "none"` and `"N/A"` — the behaviour of a model given a JSON input and no instructions.

**Why this is the root cause, not a side finding.** Every artifact defect measured in runs 3-4 has the same explanation: five rows for one dependency (no "cap per library" rule in view), a one-line summary instead of the research artifact's `surface` (no verbatim rule in view), `name: "express@5.3.0"` with `version: "5.1.0"` against an installed 5.3.0 (no output contract in view). The prompt work in tickets 16 and 17 was necessary and is currently inert; this ticket makes it reach the model.

**Acceptance criteria:**

1. `lib/engine/langgraph/role-prompt-sections.ts` exports `withInvocationUserTurn(content, invocation)`: for any role prompt content, the composed text parses back with an unchanged `system` and `corrective`, and a `user` that carries the original phase-1 body followed by the invocation.
2. `runResearchSubgraph` composes the role prompt with the invocation (`readRolePrompt` under the resolved `workerCwd`/`l3sfHome`) instead of letting `input.prompt` replace it, and leaves the prompt unchanged when no invocation was supplied.
3. A unit test covers the helper's three invariants (system and corrective preserved, phase-1 body kept, invocation last).
4. A research subgraph test drives the composed prompt through a stub whose first parse output is schema-invalid and whose second is valid: exactly two parse calls, the artifact emitted, and the second call's user message is the corrective text — proving the corrective section survives composition.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **Other skill names keep the replace semantics.** `adaptSkillToSubgraph` serves every skill name in `SKILL_ROLES`, but only research is invoked that way inside the pipeline; changing `renderPrompt` for all callers would alter planner and fixture behaviour for no measured gain. If another role becomes skill-invoked, its subgraph needs the same composition.
- **The invocation lands in the user turn, not as structured input.** The subgraph still reads it as prose; parsing it into typed state is a larger change and is not needed for the artifact to be grounded.
