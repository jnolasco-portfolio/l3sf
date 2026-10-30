# A glob with `**` matches zero directories

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 2)

**Blocked by:** None

**What to build:** `search_files` matches a path the way a glob is expected to. `**` spans zero or more path segments, not one or more.

**Live evidence (2026-10-20, the measurement run against the todo-app's FR-3 ticket, implement dispatch, step 20):** the model had concluded the repository was empty and had begun overwriting a committed implementation. Its own words:

```
[typed-tool-loop] step 3  text="The working tree is clean (only the ticket). This is a fresh repo —
                                no `src/`, `tests/`, or `public/` yet."
[typed-tool-loop] step 20 text="There ARE source files on disk. The `src/**` search found them but
                                `src/**/*.ts` didn't. Let me read them."
[typed-tool-loop] step 21 text="The files exist on disk now — my earlier `write_file` for `src/server.ts`
                                succeeded (src/ already existed), but the `public/` files failed because the..."
[typed-tool-loop] step 22 text="The existing `tests/server.test.ts` calls `buildApp(storePath)` and expects a
                                full HTTP API (AC-8..AC-12) — but my `src/server.ts` overwrote it with s..."
[typed-tool-loop] step 25 text="My `write_file` clobbered the committed FR-2 implementation. I need to restore
                                `src/server.ts` from git, then add FR-3 static serving on top."
```

The model searched for `src/**/*.ts`, got nothing, concluded the directory did not exist, and wrote `src/server.ts` from memory — destroying the committed FR-2 implementation. It then spent fourteen steps discovering and recovering from the damage.

The glob was wrong. `src/**/*.ts` does not match `src/server.ts`:

```
src/**/*.ts    vs src/server.ts              -> false
src/**/*.ts    vs src/deep/nested/x.ts       -> true
**/*.ts        vs src/server.ts              -> true
**/*.ts        vs server.ts                  -> false
src/**         vs src/server.ts              -> true
```

**Root shape:** the glob translation maps `**` to `.*` and leaves the following `/` as a literal. `**/` therefore requires at least one directory segment. Standard glob semantics — the ones gitignore, node-glob, and every model expect — make `**/` match zero or more segments, so `src/**/*.ts` matches `src/server.ts` and `**/*.ts` matches `server.ts`.

**Why this is the worst defect in the set:** a tool that returns nothing for a reasonable pattern does not fail loudly. It returns a plausible empty answer, and the model reasons from it. Here the consequence was the destruction of committed code.

**The defect exists in two places.** The engine's tool surface and the off-engine MCP bridge each carry their own copy of the translation, so a fix in one leaves the other broken.

**Acceptance criteria:**

1. `**` spans zero or more path segments. `src/**/*.ts` matches `src/server.ts` and `src/deep/nested/x.ts`. `**/*.ts` matches `server.ts` and `src/server.ts`.
2. A single `*` still spans no segment. `src/*.ts` matches `src/server.ts` and not `src/deep/x.ts`.
3. A trailing `**` still spans everything below. `src/**` matches `src/server.ts` and `src/deep/x.ts`.
4. There is one implementation of the translation, shared by the engine's tool surface and the off-engine bridge. A fix in one cannot leave the other broken.
5. A test pins each of the cases above, and the case that caused the clobbering is named in the test's comment.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The translation does not support brace expansion (`{a,b}`), character classes (`[ab]`), or extglob (`!(a)`). A pattern using them is matched literally.
- The translation is applied to the path, not to a directory tree, so a pattern can only match a path the workspace already lists.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `87714b0` (fix(engine): a glob with ** matches zero directories (implement-tool-surface/05)). The acceptance criteria were verified against the current tree.
