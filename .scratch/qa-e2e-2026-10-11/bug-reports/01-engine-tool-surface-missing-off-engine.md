# Bug report — `dsf-to-spec` / `dsf-refine` / `dsf-research` assume the Engine tool surface (`skill_run`, `context7_query`, `web_search`); off-Engine invocation silently degrades instead of failing

**Found at:** manual `/dsf-grill-with-docs` → `/dsf-to-spec` run against `/tmp/hello-world` on 2026-10-11 (target carries DSF scaffolding but no `.scratch/<feature>/` yet).

**Symptom:** Three Engine-only tools are assumed present by the skills that `dsf-to-spec` chains into, but none exists off-Engine:

- `skill_run` — `skills/dsf-to-spec/SKILL.md:39` mandates `skill_run('dsf-refine', { source_path: 'intent.md', feature, spec_path: 'spec.md' })`; `skills/dsf-refine/SKILL.md:73` mandates `skill_run('dsf-research', …)`; `skills/dsf-refine/SKILL.md:146` lists `skill_run` in the role allowlist.
- `context7_query` / `web_search` — `skills/dsf-research/SKILL.md:62` and `lib/engine/langgraph/prompts/dsf-research.md:23` define the research phase around them; `docs/adr/0017` lands both in `TOOL_NAMES`.

Invoked from a generic agent harness (OpenCode), the catalog exposes only `opencode.*`, `skill`, and standard fs tools. The skills neither stop nor error. The agent silently hand-executes refine's procedure (lift → research → write → changelog) and substitutes ad-hoc research (npm-registry version lookups) for `context7_query`.

**Expected:** one of —

- (a) a capability guard that refuses with a clear "run this under `dsf`" error;
- (b) a documented standalone degraded contract (e.g. write `intent.md` only, do not auto-chain; research marked explicitly unavailable); or
- (c) a harness shim exposing the engine tool surface.

**Observed:** silence. Artifacts satisfy the on-disk shape (`parseRefineSpec` → ok, 18/18 sections, `iter:"1"`) but bypass every Engine guarantee:

- no T06 transition / `spec-awaiting-human` state; no `dsf-refine` envelope;
- the Research artifact envelope is never produced or validated;
- `**Research:** context7=N queries, web_search=N queries, anchors=N` provenance is hand-written (all zeros here), not engine-stamped, and `external_dependencies` are ungrounded — `context7_id`s are `null`/unverified and versions came from the npm registry as an off-book substitute;
- the `web_search` opt-in posture (`lib/engine/seams/policy-gate.ts:33`) is unenforced: an improvising agent can reach the web through harness-native tooling without the gate ever running;
- `regenerateAcceptanceChecklist` (ADR-0014/0018) never fires;
- the `**Source:**` chain (ADR-0018/0020) is unverified end-to-end.

**Evidence (file:line):**

- `skills/dsf-to-spec/SKILL.md:39` — mandatory `skill_run('dsf-refine', …)`
- `skills/dsf-refine/SKILL.md:73,146` — `skill_run('dsf-research', …)`; role allowlist
- `skills/dsf-research/SKILL.md:62` — `context7_query` / `web_search` usage
- `lib/engine/langgraph/prompts/dsf-research.md:23` — research tool allowlist
- `lib/engine/seams/tools.ts:45-46` — `TOOL_NAMES` includes both research tools
- `lib/engine/seams/tools.ts:174-201` — catalog entries, `execute: notWired(...)`
- `lib/engine/seams/tools.ts:351-357` — wired catalog re-stubs both as `notWired`
- `lib/engine/dispatch.ts:809` — `skill_run` wired only in dispatch
- `lib/engine/seams/policy-gate.ts:33` — `web_search` opt-in gate
- `docs/adr/0017`, `docs/adr/0020` — research phase / auto-chain defined via these tools

**Impact:** Any DSF skill invoked outside `dsf run` (OpenCode, another harness, copy-paste distribution per ADR-0001) produces plausible-looking artifacts with zero Engine provenance and no research grounding — a silent contract bypass, not a visible failure. QA/review that trusts `spec.md` presence will be misled.

**Suggested fix:** prefer (a)+(b): add an explicit capability check for `skill_run` (and the research tools) before the mandatory step, and document the standalone degraded contract alongside it. Track (c) as harness work.

**Severity:** Medium (silent divergence; no data loss; blocks the Engine's auto-chain and research guarantees wherever skills run off-Engine).

**Status:** Closed — fixed in `f7e72b8`.

## Resolution

Closed as already fixed in `f7e72b8` ("feat(off-engine-skill-guard): precondition refusal + standalone contract"). That commit implements both fix options raised above:

- **(a) pre-flight refusal** — `skills/dsf-to-spec/SKILL.md` § Preconditions refuses step 4 (auto-invoke refine) when `skill_run` is absent; `skills/dsf-refine/SKILL.md` refuses its research step on the same check; `skills/dsf-research/SKILL.md` refuses when `context7_query` is absent. Each refusal is a single sentence naming the missing tool and pointing at `dsf run --prompt <text>` / `dsf tui`.
- **(b) standalone contract** — each skill gained a `## Standalone contract (off-engine invocation)` section; `docs/agents/off-engine-skill-contract.md` documents the contract end-to-end; `AGENTS.md` links it.
- Regression coverage: `tests/skills/off-engine-guard.test.ts`.

Option (c) — a harness shim exposing the engine tool surface — is not implemented; off-engine callers are routed through the engine instead.

Tracked by `.scratch/off-engine-skill-guard/issues/01-pre-flight-capability-guard.md` and `02-standalone-degraded-contract.md`, both of which name this report as their Parent.

**Report caveat:** the fix landed after this report was written. The reporter observed the pre-fix behavior — the skills hand-executed the chain (lift → research → write → changelog) with no refusal — and did not re-run against `f7e72b8`. The resolution above is read from the commit and the current skill text, not from a reproduced post-fix run.
