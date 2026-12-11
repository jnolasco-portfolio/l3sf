# The implement role grounds library surfaces from the committed spec

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**Blocked by:** 05

**What to build:** The implement role reads each dependency's pinned surface out of the committed spec, confirms the surface covers the symbols the acceptance criteria depend on, and records the confirmation. It makes no live context7 call. The library-surface-contradiction scope-change trigger becomes reachable, because the implement role finally holds a surface to contradict.

**Live evidence (2026-10-20, L3SF repo `lib/engine/langgraph/prompts/l3sf-implement.md`):** the Library grounding section instructs the agent to call `context7_query` with the entry's context7 id, and to fall back to reading the installed package's types when the context7 id is null or the result does not cover the query. On the engine path the first step always throws, so the agent falls through to the fallback on every dispatch. The 2026-10-20 sweep's clean implement run spent steps 4 through 7 on planning items and then re-derived the express and zod surfaces by reading the installed packages, inside the 40-step budget.

The prompt's "Library surface contradiction" scope-change trigger, the one that stops a dispatch when the refined binding disagrees with the installed package, is unreachable: implement never receives a surface, so it can never contradict one. The trigger's `scope_change_reason` template names a surface that does not exist.

**Root shape:** grounding was specified as a live lookup rather than as a read of a written artifact. Even with a working context7 client, the implement role would re-query on every dispatch, re-spend the steps, and the grounding would not be reproducible because it would not be in any commit.

**Fix (two parts, one home each):**

1. **Ground from the artifact.** The Library grounding section instructs the agent to read each dependency's pinned surface from the spec, confirm the surface covers the symbols the acceptance criteria depend on, and complete the grounding item. The installed-package read becomes the documented fallback for a dependency the spec marks unresolved or resolved-without-surface. The section names no live context7 call.
2. **Make the contradiction reachable.** The scope-change trigger keeps its shape and now has a surface to compare against. The trigger's reason template names the pinned surface and the observed surface.

**Acceptance criteria:**

1. The implement role prompt's library grounding section instructs the agent to read the pinned surface from the spec.
2. The prompt's library grounding section contains no instruction to make a live context7 call. A source-pin test asserts the section does not name the context7 tool.
3. The prompt names the installed-package read as the documented fallback for a dependency the spec marks unresolved or resolved-without-surface.
4. The prompt retains the library-surface-contradiction scope-change trigger, and the trigger's reason template names the pinned surface and the observed surface.
5. The grounding step still precedes the red-green cycle. A source-pin test asserts the grounding section's position relative to the cycle.
6. The prompt still instructs the role to record the grounding outcome, so a downstream reader can see which surface the implementation was built against.
7. The prompt's tool allowlist is unchanged. The implement role still declares the context7 tool, because the role wiring change in the follow-on phase may use it. This ticket changes instructions, not the allowlist.
8. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The grounding confirmation is a model assertion recorded in the audit trail. Nothing mechanically verifies that the implementation used the pinned surface. Mechanising that is a separate change.
- A spec written before the durable-artifact change carries no pinned surface. The prompt's fallback covers it.
- The prompt is roughly 24 KB and this edit adds to it. Shrinking the prompt is a later phase.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `d043a6f` (fix(prompts): the implement role grounds library surfaces from the committed spec (dependency-resolution-grounding/06)). The acceptance criteria were verified against the current tree.
