# Bug report 13 — the grounding fallback was unsatisfiable: a workspace-rooted search cannot discover `node_modules`

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (ticket 04 implement dispatch), 2026-10-20
**Severity:** high (the dispatch spent its entire 40-step budget on grounding and never wrote a line of code)
**Status:** FIXED+MERGED — fix `2d34f94`, merge `eb41629` (`implement-grounding-node-modules-path/01`, gates 1714/1714, two-axis review clean after fold-ins)

## What happened

The implement role's Library grounding says to fall back to "reading `node_modules/<name>/` types" when the `context7_id` is null or the context7 result does not cover the query. The dispatch did exactly that and spent 40 steps on it:

- step 7 — "context7 isn't wired in this environment. Per the grounding procedure, I'll fall back to reading the installed `node_modules` types directly"
- step 8 — "node_modules isn't present yet" (false)
- steps 9-12 — installed the dependencies through the test tool to make them "present"
- steps 29-39 — hunting for express's declaration files: "Let me find the actual .d.ts file", "Express 5.3.0 doesn't bundle its own types — they come from `@types/express` which I just installed", repeated `search_files` calls that returned nothing, ending at the step ceiling with no code and no commit.

## Root shape

`LocalWorkspace.listFiles` skips `node_modules` (the `entry.name === ".git" || entry.name === "node_modules"` guard in `lib/engine/seams/workspace/local.ts`), and `search_files` / `search_content` are built on it. So a workspace-rooted search cannot discover the installed packages, and the grounding fallback as written had no workable path — the role guessed and burned its budget. `read_file` by explicit path works.

## Fix

The grounding step 3 now reads the package's files by explicit path and names them: `node_modules/<name>/package.json` for the version, the `exports` map and the `types`/`typings` pointer (the declaration file may be `.d.cts`), and `node_modules/@types/<name>/index.d.ts` for packages that ship no types — express is one.

Review fold-ins corrected two overstatements in the first draft: a search **scoped** to `node_modules/<name>` does work (only a workspace-rooted search cannot discover it), and the types pointer is the `types` condition, not the `exports` map.
