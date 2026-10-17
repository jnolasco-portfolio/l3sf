# 04: Scope the implement precondition so an on-engine dispatch cannot self-refuse

**What to build:** `lib/engine/langgraph/prompts/dsf-implement.md` tells the model to refuse when `skill_run` is absent, while the implement tool allowlist (`skills/dsf-implement/schemas.ts` `RoleTooling.tools`) deliberately excludes `skill_run`. An engine dispatch that reads the precondition literally therefore concludes it is off-engine and parks the ticket at T12 instead of implementing. Mirror the refine fix (`6e2b54e`): state that `skill_run` is not part of the implement surface, scope the check to the harness, and add the engine-path carve-out (`dsf run` / `dsf tui` / `dsf dispatch` / `dsf resume` can never trip it; a tool-less finalize turn is not a precondition failure). See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/04-implement-on-engine-self-refuses-as-off-engine.md`.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] The `## Preconditions` section states that `skill_run` is not part of the implement allowlist and its absence from that allowlist is expected.
- [ ] The precondition distinguishes "off-engine harness" from "engine dispatch": the engine paths are named as carve-outs that can never trip the refusal.
- [ ] The tool-less finalize turn is explicitly named as not a precondition failure.
- [ ] The off-engine refusal wording (`skill_run`, `dsf run --prompt`, `dsf tui`, security-failure sentence) remains present so genuine off-engine callers still refuse.
- [ ] `npx tsx --test tests/skills/off-engine-guard.test.ts` passes with 0 failures.
- [ ] A deterministic check rejects a `scope_change` envelope whose stated reason is an off-engine precondition refusal, so the ticket cannot reach T12 on that basis alone.
