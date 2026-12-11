# 01: Restore the precondition-refusal Hard rule in l3sf-refine and l3sf-research

**What to build:** The two chain-skill prompt files again carry a `Precondition refusal` Hard-rules bullet so the off-engine guard suite passes and the three chain skills document the refusal identically. Adding the bullet to `lib/engine/langgraph/prompts/l3sf-refine.md` and `lib/engine/langgraph/prompts/l3sf-research.md` makes `tests/skills/off-engine-guard.test.ts` green.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] `lib/engine/langgraph/prompts/l3sf-refine.md` Hard rules contains a bullet matching `/Precondition refusal:/` that names `skill_run`, points at `l3sf run --prompt` / `l3sf tui`, and forbids writing `spec.md` off-engine.
- [x] `lib/engine/langgraph/prompts/l3sf-research.md` Hard rules contains a bullet matching `/Precondition refusal:/` that names the missing tool(s), points at `l3sf run --prompt` / `l3sf tui`, and forbids hand-research / stub envelopes.
- [x] `lib/engine/langgraph/prompts/l3sf-research.md` `## Preconditions` still contains `Precondition tool absent` (pinned at line 159).
- [x] `npx tsx --test tests/skills/off-engine-guard.test.ts` passes with 0 failures.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
