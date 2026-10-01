# 02: Register six DSF-runtime skills in `lib/engine/seams/skill-registry.ts`

**What to build:** `dsf dispatch` can resolve the six DSF-runtime skills
(`triage`, `refine`, `implement`, `review`, `verify`, `merge`) through the
engine seam without throwing `SkillNotFoundError`. The skill-registry tests
in `tests/engine/seams/skill-registry.test.ts` pass.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Acceptance criterion 1: `lib/engine/seams/skill-registry.ts` auto-registers all six DSF-runtime skills at module load by walking `skills/dsf-*/SKILL.md` and `register(name, schema, execute)`-ing each.
- [ ] Acceptance criterion 2: Each registered skill's `execute` body either dispatches through the real subgraph or returns a structured "not-implemented" error envelope (no silent success).
- [ ] Acceptance criterion 3: `npm test tests/engine/seams/skill-registry.test.ts tests/engine/seams/tools.test.ts` exits 0.
- [ ] Acceptance criterion 4: `npm test` overall exits 0.
