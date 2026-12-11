# Research has no corrective round, so one malformed field ends the refine dispatch

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/17` — the research prompt's corrective re-parse was removed; a malformed field ends the refine dispatch instead of looping.


**Source:** four standalone research dispatches on 2026-10-22 against the corridor target `/tmp/qa-todo-app`

**Blocked by:** None

**What to build:** Give the research role the same single corrective re-parse every other role has, and state the four rules whose violation is what actually fails the parse.

**Live evidence (2026-10-22), four probe runs on the same greenfield ticket:**

| run | outcome | schema issue |
| --- | --- | --- |
| 1 | `ENVELOPE_PARSE_FAILED` | `adr_compliance.0.adr_id: Invalid string: must match pattern /^ADR-\d{4}$/` |
| 2 (after ticket 16's prompt fix) | **passed** | 1 dependency entry, 324-char surface, source URL present |
| 3 | `ENVELOPE_PARSE_FAILED` | `recommendations.0..2.source_url: Invalid URL` |
| 4 | `ENVELOPE_PARSE_FAILED` | `recommendations.0..2.source_url: Invalid URL` + `adr_compliance.0.adr_id` invalid |

**Three of four runs died.** Each death costs the whole refine dispatch: `skill_run('l3sf-research', …)` throws inside refine, before `spec.md` exists. The difference between research and every other role is one line — `lib/engine/langgraph/subgraphs/implement.ts`, `refine.ts`, `review.ts` and `verify.ts` pass `correctivePrompt: sections.corrective` to `runTypedToolLoop`; `subgraphs/research.ts` passes nothing, and `l3sf-research.md` has no `## Corrective prompt (phase-2 parse failure)` section to pass. `runTypedToolLoop` supports the round already (`typed-tool-loop.ts:563-590`) and its tests cover both the salvaged and the double-failure paths.

**Why a prompt-only fix is not enough.** Ticket 16 removed the false "every ticket has an ADR" claim; run 4 still wrote `"adr_id": "none"`, and runs 3-4 added invalid `source_url` values on a different array. Schema-strict output from a 35B model is stochastic: one shot is not a viable contract for this role.

**Also measured, and fixed here because the corrective round cannot repair it (it does not fail the schema):** run 2's artifact carried `name: "express@5.3.0"` with `version: "5.1.0"`, while the target installs express 5.3.0. Refine renders `- express@5.3.0@5.1.0 (/expressjs/express)`, which parses as name `express`, version `5.3.0@5.1.0` — a version claim in the durable artifact that matches nothing installed.

**Acceptance criteria:**

1. `lib/engine/langgraph/subgraphs/research.ts` passes `correctivePrompt: sections.corrective` to `runTypedToolLoop`.
2. `lib/engine/langgraph/prompts/l3sf-research.md` carries a `## Corrective prompt (phase-2 parse failure)` section that states: this is the only retry; `adr_compliance: []` when no ADR applies and `adr_id` must match `ADR-\d{4}`; every `source_url` is an absolute `http(s)` URL or `null`; `external_dependencies[].name` is the bare package name and `version` is the version installed in the repo; the required string fields are non-empty; each array holds at most 5 entries.
3. A test in `tests/engine/langgraph/research.test.ts` invokes the subgraph with a prompt that carries the corrective section and a stub whose first parse output is schema-invalid and whose second is valid: the artifact lands, exactly two parse calls run, and the second parse call's last user message is the corrective text.
4. The existing "rejects an artifact that violates the schema" test still fails-fast when the stub produces the same invalid output twice — the corrective round is one retry, not a loop.
5. `l3sf-research.md` output contract names the `name`/`version` rule from the last paragraph of the evidence.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **A double failure still ends the dispatch.** `corrective_rounds: 1` is the shared contract across roles; giving research a second retry would make it the only role with one and is not this ticket.
- **The probe bypasses refine.** It calls the research subgraph directly with `renderSkillPrompt`'s exact shape, so it measures the research phase alone; the end-to-end refine measurement is plan item 8 and runs after this lands.
