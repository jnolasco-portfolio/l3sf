# The research prompt says every ticket has an ADR, and a greenfield repo has none

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/16` — the research prompt now emits an empty `adr_compliance` array for repos with no ADRs instead of claiming one exists.


**Source:** the standalone research probe of 2026-10-22 (`/tmp/research-probe.mts`), run against the corridor target `/tmp/qa-todo-app`

**Blocked by:** None

**What to build:** Make the research prompt tell the role the truth about a repo with no ADRs — emit `adr_compliance: []` — so an honest greenfield answer stops killing the research phase.

**Live evidence (2026-10-22):** one standalone research dispatch on the corridor target failed with:

```
DispatchError: dispatch(research): ENVELOPE_PARSE_FAILED — envelope parse failed with no corrective round:
No object generated: response did not match schema. — raw output excerpt:
{ "adr_compliance": [ { "adr_id": "none", "detail": "No ADRs present in this greenfield repository. …" } ] }
schema issues: adr_compliance.0.adr_id: Invalid string: must match pattern /^ADR-\d{4}$/
```

The target is a greenfield repo: `git init`, `package.json`, no `docs/adr/`. The model read the repo correctly and said so. Three prompt sentences told it to do something else:

1. `## Hard rules` — **"Never skip ADR-compliance check. Every ticket has at least one applicable ADR."** False on this repo.
2. `## Hard rules` — "**Never invent libraries, file paths, or ADR ids.** If a query returns nothing, emit null fields with an empty array entry." "Empty array entry" is not a shape: every `AdrComplianceSchema` field is required and non-nullable, so the only honest form with nothing to report is an empty array.
3. Step 5 says "For each ADR in `## Applicable ADRs`" — the greenfield feature ticket carries no such section, so the model had nothing to iterate over and no instruction for that case.

**What that costs.** Research runs with `corrective_rounds: 0` (`lib/engine/langgraph/typed-tool-loop.ts:563-574`), so one schema violation ends the research phase, and refine's `skill_run('l3sf-research', …)` throws — the whole refine dispatch dies before the spec is written. The schema itself is fine: `adr_compliance: []` validates (`tests/skills/l3sf-research/schemas.test.ts:158,168`). The prompt is what is wrong.

**Acceptance criteria:**

1. The hard rule no longer claims every ticket has an applicable ADR. It states that a ticket with no applicable ADR emits `adr_compliance: []`, and that an invented id is a schema failure (`adr_id` must match `ADR-\d{4}`).
2. Step 5 names the no-ADR case: no `## Applicable ADRs` section, or a section listing none, emits an empty array.
3. The "Never invent … ADR ids" rule stops saying "empty array entry" and says what to emit instead: null fields on a single entry when the lookup returned nothing, an empty array when there is nothing to record.
4. A test pins the new sentence and rejects the "Every ticket has at least one applicable ADR" claim, so it cannot come back.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **Research has no corrective round.** Every other role re-prompts once on a schema failure; research ends the dispatch. Relaxing that is an engine change (`typed-tool-loop.ts` caller in `subgraphs/research.ts`) and belongs to its own ticket; the prompt fix makes the common greenfield case honest, it does not make the phase robust to every malformed field.
- **The probe ran with a hand-built prompt.** It replicates `renderSkillPrompt` exactly (`lib/engine/langgraph/skill-executors.ts:64-75`), but the failure it exposes is a contradiction between the prompt's own text and the schema, which no prompt rendering can fix.
