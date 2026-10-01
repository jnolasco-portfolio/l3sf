# Bug 02 — runtime skill `execute` bodies are stubs; skill-registry tests fail

## Severity
Blocker for `dsf` runtime paths that load through `skill_run`. 4 test failures
in `tests/engine/seams/skill-registry.test.ts` and `tests/engine/seams/tools.test.ts`.

## Symptoms
- `npm test` baseline reports 4 failures:
  - `tests/engine/seams/skill-registry.test.ts` — "all six runtime skills are
    registered by name" → `SkillNotFoundError: no skill registered under 'implement'`.
  - Same suite — "a runtime skill's schemas round-trip its typed contract" →
    same root cause.
  - Same suite — "runtime skill execute bodies are stubs until the subgraph
    migrations" → assertion failure.
  - `tests/engine/seams/tools.test.ts` — "wired tools: skill_run routes a
    registered skill through its role subgraph" → expected
    `DispatchError`, got `SkillNotFoundError: no skill registered under 'triage'`.

## Root cause
The runtime skill registry in `lib/engine/seams/skill-registry.ts` does not
register the six DSF-runtime skills (`triage`, `refine`, `implement`, `review`,
`verify`, `merge`) at module load. The DSF-runtime skills live under
`skills/dsf-*/` and `.opencode/skills/dsf-*/` (symlinked), but the engine
seam does not auto-register them — they need to be loaded explicitly via the
subgraph carrier wired in `lib/engine/langgraph/`.

The third test title ("runtime skill execute bodies are stubs until the
subgraph migrations") suggests the team had a deliberate "stub until subgraph
migration lands" milestone, and the migration did not land.

## Why it matters
- `dsf dispatch` (the main runtime entrypoint for skill execution) cannot
  resolve role skills. Any `dsf` workflow that exercises a role through
  `skill_run` will hit `SkillNotFoundError`.
- The QA E2E sweep needs to dispatch every DSF-runtime skill. All skill-execution
  paths will fail at the registry seam.

## Evidence
- `npm test` baseline: `/tmp/qa-e2e-test-baseline.txt`.
- `lib/engine/seams/skill-registry.ts` line 67 — `loadSkill` throws
  `SkillNotFoundError` when the name is not in the registry.
- `tests/engine/seams/tools.test.ts` line 317 — expects a `DispatchError`,
  indicating the test was authored against a planned wired-tools path that
  the registry currently does not implement.
- `tests/engine/seams/skill-registry.test.ts` line 103 — `loadSkill('implement')`
  expected to resolve, currently throws.

## Fix direction (proposed)
Two layers:

1. **Auto-register the six DSF-runtime skills** at engine boot. Walk
   `skills/dsf-*/SKILL.md`, parse the frontmatter, and `register(name, schema,
   execute)` for each.
2. **Replace the stub `execute` body** with the real subgraph dispatch. Until
   then, the `execute` callback can return a structured "not implemented"
   error so callers don't silently succeed.

## Acceptance criteria
1. `npm test` exits 0.
2. `tests/engine/seams/skill-registry.test.ts` and `tools.test.ts` pass.
3. `lib/engine/seams/skill-registry.ts` registers all six DSF-runtime skills
   at module init.
4. Each registered skill has either a real `execute` body or a clearly-typed
   not-implemented response (not a silent stub that returns a fake success).
