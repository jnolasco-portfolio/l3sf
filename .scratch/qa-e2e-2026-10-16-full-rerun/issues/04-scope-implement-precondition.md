# 04: Scope the implement precondition so an on-engine dispatch cannot self-refuse

**What to build:** `lib/engine/langgraph/prompts/l3sf-implement.md` tells the model to refuse when `skill_run` is absent, while the implement tool allowlist (`skills/l3sf-implement/schemas.ts` `RoleTooling.tools`) deliberately excludes `skill_run`. An engine dispatch that reads the precondition literally therefore concludes it is off-engine and parks the ticket at T12 instead of implementing. Mirror the refine fix (`6e2b54e`): state that `skill_run` is not part of the implement surface, scope the check to the harness, and add the engine-path carve-out (`l3sf run` / `l3sf tui` / `l3sf dispatch` / `l3sf resume` can never trip it; a tool-less finalize turn is not a precondition failure). See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/04-implement-on-engine-self-refuses-as-off-engine.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] The `## Preconditions` section states that `skill_run` is not part of the implement allowlist and its absence from that allowlist is expected.
- [x] The precondition distinguishes "off-engine harness" from "engine dispatch": the engine paths are named as carve-outs that can never trip the refusal.
- [x] The tool-less finalize turn is explicitly named as not a precondition failure.
- [x] The off-engine refusal wording (`skill_run`, `l3sf run --prompt`, `l3sf tui`, security-failure sentence) remains present so genuine off-engine callers still refuse.
- [x] `npx tsx --test tests/skills/off-engine-guard.test.ts` passes with 0 failures.
- [x] A deterministic check rejects a `scope_change` envelope whose stated reason is an off-engine precondition refusal, so the ticket cannot reach T12 on that basis alone.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
