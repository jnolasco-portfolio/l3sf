# 13: Retire OpenCode from runtime + ADR-0011 + glossary + spec update

**What to build:** Final cleanup ticket. The Harness's opencode
references are fully removed (runtime path is already off opencode after
ticket 01; this ticket removes the residual references), the agents/
worker prompt files are either deleted or reduced to thin pointers, the
new ADR records the migration decision, the glossary gains the new terms,
and `docs/spec.md` is updated to describe the new dispatch primitive's
internal shape.

**Blocked by:** 12

Status: needs-triage

- [x] `agents/dsf-{triage,refine,implement,review,verify,merge,ci}.md` are deleted from the runtime path; if any are preserved, they are moved to `agents/.retired/dsf-<role>.md` and reduced to a single-line pointer to the corresponding subgraph
- [x] `package.json` no longer references opencode in any `dsf.*` field; any leftover `dsf.opencodeBin` config key is removed
- [x] `lib/engine/harness-permissions.ts` no longer reads `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, or `OPENCODE_CONFIG_CONTENT`
- [x] `lib/boot-check.ts` no longer mentions opencode; the boot-check refusal codes are reduced to harness-shape concerns only
- [x] `docs/adr/0011-vercel-langgraph-dispatch.md` is written. It records: (a) the migration decision, (b) the layered architecture (Engine → LangGraph subgraph → Vercel AI SDK → typed tools → plain TS services), (c) cross-references to ADR-0007, ADR-0008, ADR-0009, ADR-0010, (d) the rationale for each locked decision (top-level graph scope, Sqlite checkpoint, OpenCode off the runtime, deterministic CI, native CodingAgent), (e) the consequence that ADR-0009's "single-install harness" framing is now "single-install Engine + LangGraph subgraphs + plain TS services" rather than "Engine + opencode workers"
- [x] `CONTEXT.md` gains entries for: `LangGraph Subgraph`, `Vercel AI SDK Agent`, `Policy Gate`, `Coding Agent` (the typed interface, not the opencode role), `Workspace`, `Repository`, `ArtifactStore`. The `Provider` entry is reframed to mean "the typed `CodingAgent` implementation" — `opencode` is no longer mentioned as a workflow Provider
- [x] `docs/spec.md` is updated: the dispatch primitive's internal shape is described (LangGraph subgraph per role → Vercel AI SDK → typed tools → plain TS services); the external `dsf <verb>` and `runAgent({role, ...})` contract is unchanged
- [x] `docs/adr/0009-single-install-harness.md` is updated to reflect that the Harness no longer ships a worker runtime — only the Engine + LangGraph subgraphs + plain TS services
- [x] `README.md` mentions that OpenCode is the human's CLI/IDE of choice for the factory but plays no role in the workflow runtime
- [x] A new `tests/adr-0011-refs.test.ts` asserts that no Engine code path imports anything from `lib/engine/providers/` (the directory was removed in ticket 01, but this test guards against re-introduction)
- [x] All existing tests still pass
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
