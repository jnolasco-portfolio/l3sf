# The spec must carry the researched surface verbatim

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/15` — the refine prompt now requires verbatim dependency surfaces from research, not paraphrased summaries.


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, ticket 03 / FR-1 CLI)

**Blocked by:** None

**What to build:** The specification's `## External Dependencies` section carries the research artifact's `surface` field character for character. A paraphrase of it is not a grounding, and a paraphrase that renames a symbol is a contradiction the implement role has to stop for.

**Live evidence (2026-10-22, the first implement dispatch of ticket 03):** the implement role stopped at T12 with a precise diagnosis.

> "Library surface contradiction: spec pins zod@4.6.7 core namespace (z.core.$ZodObject, .passthrough(), z.$ZodError/issues[]) but the installed package does not expose that surface — core $Zod* constructors throw 'Cannot redefine property: _zod' at module scope and z.$ZodError is undefined. Stopped at T12 for human decision per the Library surface contradiction rule."

The contradiction is real. The installed zod@4.6.7 exposes:

```
zod.core.$ZodObject    function      zod.core.$ZodError   function
zod.core.$ZodString    function      zod.$ZodError          undefined
zod.core.$ZodUUID      function      zod.ZodError           function
zod.core.$ZodBoolean   function      zod.core.$ZodArray     function
```

Every symbol the spec pins is present except `z.$ZodError` — the spec dropped the `core.` prefix from one symbol. The spec's line reads:

> "- zod@4.6.7 (zod|4.6.7) — runtime validation for the on-disk schema and CLI input; `safeParseAsync()` on `.todo.json`, `.safeParse()` on the `add` title, `z.$ZodError`/`issues[]` (`code`, `path`, `message`) surfaced to stderr on failure. _(researched)_"

**Root shape:** the two role prompts disagree about what the section carries.

- The refine prompt says: "Embed `external_dependencies` into `## External Dependencies` — one bullet per resolved entry, `- <name>@<version> (<context7_id>)`". It specifies the bullet's PREFIX and says nothing about the surface.
- The implement prompt says: "`## External Dependencies` carries, per dependency, the resolved version, the context7 id, **the canonical documentation excerpt the research phase fetched**, and the URL that excerpt came from. Read them from there."

The research artifact's `surface` field holds the excerpt verbatim. The refine role paraphrased it into prose and renamed a symbol in the paraphrase, and the implement role — grounding against the spec, as the contract says — found the contradiction and stopped rather than coding against a surface that is not there.

**The workflow worked. The spec did not.**

**Acceptance criteria:**

1. The refine prompt says the bullet carries the research artifact's `surface` field VERBATIM, and says not to summarise, shorten, or re-name a symbol in it.
2. The refine prompt says why: the implement role grounds against this text, and the Orchestrator's library-surface-contradiction check compares it against the installed package, so a paraphrase that renames a symbol is a contradiction the implement role must stop for.
3. The implement prompt's statement that the section carries the canonical excerpt says "verbatim", so the two prompts say the same thing.
4. A test pins the refine prompt's instruction and the implement prompt's wording, so the two cannot drift apart again.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The contradiction check caught the drift, which is the expensive way to find it.** The drift is in the spec, and the spec is approved by a human at the spec gate. A human reading a paraphrased surface cannot tell it is paraphrased.
- **The research artifact's `surface` is an excerpt, not the whole API.** A symbol the excerpt does not mention is not pinned by the spec, and the implement role is free to use it or not. The contradiction check only fires for a symbol the spec DOES name.
