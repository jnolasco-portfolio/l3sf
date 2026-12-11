# Implement prompt: the grounding fallback must name the paths — `search_files` does not descend into `node_modules`

**Status:** done

**What to build:** one fold-in in the Library grounding section of `lib/engine/langgraph/prompts/l3sf-implement.md` (step 3, the `node_modules/<name>/` fallback), plus a source pin in `tests/agent-frontmatter-audit.test.ts`.

**Live evidence (sweep qa-e2e-quick-2026-10-20-ling, ticket 04 implement dispatch, 2026-10-20):** the dispatch spent its entire 40-step budget on grounding and never wrote a line of code. Steps 6-12: "context7 isn't wired in this environment… fall back to reading the installed `node_modules` types directly" → "node_modules isn't present yet" (false) → "Let me install dependencies" (it ran an install through the test tool) → "express@5.3.0 and zod@4.6.7 are installed". Steps 29-39: hunting for express's type definitions — "Let me find the actual .d.ts file", "Express 5.3.0 doesn't bundle its own types — they come from `@types/express` which I just installed", "Let me check the express-serve-static-core router's 405 behavior", repeated `search_files` calls that returned nothing, ending at the 40-step ceiling with no commit.

**Engine fact the prompt must state:** `LocalWorkspace.listFiles` skips `node_modules` (see the `entry.name === ".git" || entry.name === "node_modules"` guard in `lib/engine/seams/workspace/local.ts`), and `search_files` / `search_content` are built on it. A search **rooted at the workspace** therefore cannot discover `node_modules` (a search scoped to `node_modules/<name>` does work). The fallback "read `node_modules/<name>/` types" must therefore name the paths: read `node_modules/<name>/package.json` for the version, the `exports` map, and the `types` condition (or the top-level `types`/`typings` field) — that pointer names the declaration file, which may be `.d.cts`; when a package ships no types (express does not — its types come from `@types/express`), read `node_modules/@types/<name>/index.d.ts`. A role that keeps searching burns the whole step budget and lands nothing.

**Prompt fix (writing-for-agents):** state the target behavior in the existing step 3 — the fallback reads the package's files by explicit path because search does not descend into `node_modules`; name the two paths to read (`package.json` for the version and `exports` map, then the `.d.ts` the `exports` map points at). No new section; fold into step 3; do not restate the fallback rule elsewhere.

**Acceptance criteria:**
1. `## Library grounding` step 3 says the `node_modules` fallback reads the package's files by explicit path, naming `node_modules/<name>/package.json` (version, `exports` map, `types`/`typings` pointer, possibly `.d.cts`) and the `node_modules/@types/<name>/index.d.ts` case for packages that ship no types. The rationale must match the code: a search **rooted at the workspace** cannot discover `node_modules` (the workspace file listing skips that directory).
2. One source-pin test in `tests/agent-frontmatter-audit.test.ts` (anchored on stable identifiers, sibling pin style).
3. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (prompt file) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). One insertion site; prune adjacent text that contradicts it.

**Residual to record (not in scope):** the same dispatch installed `@types/express` — a dependency the spec's `## External Dependencies` does not name — through the test tool, and kept going instead of stopping at T12 under "New dep not vetted by l3sf-research". The engine has no guard on dependency additions; that is a design question, not a prompt fix.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `2d34f94` (fix(prompts): implement's node_modules grounding fallback names the paths to read (implement-grounding-node-modules-path/01)). The acceptance criteria were verified against the current tree.
