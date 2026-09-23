# 03: Convert runtime skill prompts to typed contracts

**What to build:** Every runtime skill
(`skills/<role>/SKILL.md`) gains a sibling `schemas.ts` (Zod) and
`tooling.ts` (which typed tools the role consumes). The markdown view
stays as the human-readable description; the typed contracts are what the
per-role subgraphs bind. After this ticket, the runtime skills ship a
typed input/output schema and an explicit tool list per role, ready for
each role's LangGraph subgraph to consume. This is purely additive — no
behavior change. The `Skill<I,O>` interface from ticket 01 becomes the
canonical type for each skill's I/O.

**Blocked by:** 01

Status: needs-triage

- [x] `lib/engine/seams/skill-registry.ts` exists with a `Skill<I,O>` factory `defineSkill({ name, inputSchema, outputSchema, execute }): Skill<I,O>` plus a `loadSkill(name): Skill<unknown, unknown>` lookup that reads from a single registry table
- [x] `lib/engine/seams/skill-registry.test.ts` covers `defineSkill` round-trip + a stub skill that returns its input verbatim
- [x] For each runtime skill (`skills/{triage,refine,implement,review,verify,merge}/SKILL.md`), a new `schemas.ts` sibling exports: the role-specific input Zod (e.g. `TriageInputSchema`, `RefineInputSchema`, …), the role-specific output Zod (e.g. `TriageAnalysisSchema` — referencing the existing `lib/engine/envelope_impl/schemas.ts` constants where applicable), and a `RoleTooling` constant listing which tools the role consumes
- [x] `lib/engine/seams/skill-registry.ts` registers each runtime skill by name with its input/output schemas — the registration is data-only; no execute bodies yet (those land with the per-role subgraph migrations)
- [x] `skills/<role>/SKILL.md` files are unchanged (the markdown view is preserved verbatim per the spec)
- [x] A `tools-bind.ts` per role (`skills/<role>/tools-bind.ts`) maps the role's declared tool list to the Vercel AI SDK `tool()`-wrapped functions, so the per-role subgraphs can `bindTools(role.tools)` uniformly
- [x] `tests/skills/<role>/schemas.test.ts` per role: at least one positive and one negative parse against the role's input/output schema, demonstrating the contract holds
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
