Status: done
Type: bug

# Refine Sub-agent writes spec sidecar outside `.scratch/`

## Problem

`l3sf run` (and any other path that drives a Refine pass) leaves a stray
`spec.md` at `<cwd>/<feature>/spec.md` in addition to the canonical
`<cwd>/.scratch/<feature>/spec.md`. The engine still produces the
canonical spec correctly — the stray is a side effect that pollutes the
working tree and breaks the invariant that the durable spec lives only
under `.scratch/`.

## Reproduction

In a target repo at `/tmp/hello-world/` (an empty scaffold), run:

```bash
l3sf run \
  --prompt="Add a greeting endpoint that returns canned hello-world JSON" \
  --feature=hello-worldv2
```

Let the workflow reach the first human gate.

Observed (`tree /tmp/hello-world`, after `ls -la` of dotfiles):

```
.scratch/hello-worldv2/spec.md           5774 B   canonical (engine emit)
.scratch/hello-worldv2/issues/01-...md   3068 B   canonical ticket
hello-worldv2/spec.md                    4893 B   STRAY (agent tool loop)
hello-worldv2/                            (dir)    contains only the stray
```

Two files differ in size and timestamp:
- `hello-worldv2/spec.md` — 4893 B at 22:50 (agent's first write, lacks
  `iter` frontmatter, no `## Changelog` entry, content is the raw
  tool-loop output).
- `.scratch/hello-worldv2/spec.md` — 5774 B at 22:51 (engine emit's
  re-serialization: includes `iter`, `## Changelog`, full 18 sections).

The first `l3sf run` (with `--feature=hello-world`, before changing the
slug) was reported as `wontfix` and refused dispatch, but its earlier
output left a stray `hello-world/spec.md` at the same wrong path. The
bug reproduces regardless of whether dispatch reaches the agent or
not.

## Root cause

`lib/engine/langgraph/subgraphs/refine.ts:60-77` ships the path as a
template literal in the Sub-agent's prompt:

```ts
const TOOL_LOOP_PROMPT =
  "Read the feature spec (from the prompt context / ticket), refine it, " +
  "write the spec sidecar file at .scratch/<feature>/spec.md, and return your final typed envelope.\n\n" +
  ...
```

The agent receives `.scratch/<feature>/spec.md` as a literal string with
`<feature>` as an unrendered placeholder. In observed runs, the model
substitutes `<feature>` with the actual feature slug (e.g. resolves to
`hello-worldv2`) but drops the `.scratch/` prefix, writing to
`hello-worldv2/spec.md` instead. The Sub-agent's `write` tool resolves
relative paths against the agent's cwd, producing `<cwd>/<feature>/spec.md`.

The engine's `emit` node (`refine.ts:174-211`) computes the correct
path and re-serializes the spec with the `iter` frontmatter, so the
canonical file lands at the right place. The stray from the tool loop
is never cleaned up.

The engine already has a fallback path resolver at
`lib/engine/verbs/dispatch.ts:343`:

```ts
const fallbackPath = resolve(cwd, ".scratch", feature, "spec.md");
```

…but this only runs when the Sub-agent's envelope carries an inline
`content` payload (no `uri`). When the Sub-agent writes the file
itself and returns a canonical artifact (uri + sha), the fallback never
fires, and the Sub-agent's `uri` is trusted as-is.

## Proposed fix

Two complementary changes:

1. **Render the placeholder in `TOOL_LOOP_PROMPT`.** Replace
   `.scratch/<feature>/spec.md` with a concrete
   `.scratch/${feature}/spec.md` so the agent sees a fully-resolved
   relative path it can copy verbatim into its `write` tool call.

2. **Guard the write seam.** Reject or relocate any `output_artifacts`
   entry whose resolved path does not start with `.scratch/` (after
   `path.resolve(cwd, uri)`). The right place is
   `hydrateSpecArtifacts` in `lib/engine/verbs/dispatch.ts:335-369` —
   when `inline.uri` resolves to a path outside `.scratch/`, rewrite
   to `fallbackPath` (or refuse with a typed error so the dispatch
   fails loudly instead of silently producing a stray).

## Affected code

- `lib/engine/langgraph/subgraphs/refine.ts:60-77` — `TOOL_LOOP_PROMPT`
  with unrendered placeholder.
- `lib/engine/langgraph/subgraphs/refine.ts:174-211` — emit node
  re-writes the correct path; the stray is never cleaned up.
- `lib/engine/verbs/dispatch.ts:335-369` — `hydrateSpecArtifacts`
  trusts the Sub-agent's `uri` even when it lands outside `.scratch/`.
- `lib/engine/verbs/run.ts` — `l3sf run` exposes the bug end-to-end.

## Acceptance criteria

- [x] After `l3sf run` against an empty scaffold, exactly one
      `spec.md` exists at `<cwd>/.scratch/<feature>/spec.md`; no file
      at `<cwd>/<feature>/spec.md`; no empty `<feature>/` directory.
- [x] The Sub-agent prompt contains a fully-resolved path
      (`.scratch/<actual-feature>/spec.md`), not a template literal.
- [x] `hydrateSpecArtifacts` rejects or relocates artifacts whose
      resolved path escapes `.scratch/`.
- [x] A unit test in `tests/refine-*.test.ts` stubs a Sub-agent
      envelope with `uri: "feature/spec.md"` and asserts the engine
      either rewrites the path to `.scratch/feature/spec.md` or
      refuses with a typed error.
- [x] An integration test runs `l3sf run` against a temp target repo
      and asserts the tree contains only `.scratch/<feature>/spec.md`
      and the canonical ticket.

## Test plan

1. **Unit (engine seam)**: in
   `tests/engine/verbs/dispatch.test.ts`, add a case where
   `hydrateSpecArtifacts` is called with an envelope whose
   `output_artifacts[0].uri` resolves outside `.scratch/`. Assert the
   artifact ends up at `cwd/.scratch/<feature>/spec.md` (or the
   dispatch refuses).
2. **Unit (Sub-agent prompt)**: snapshot the rendered
   `TOOL_LOOP_PROMPT` for a known feature slug and assert the string
   contains `.scratch/hello-worldv2/spec.md` (not the literal
   `<feature>` placeholder).
3. **Integration (`l3sf run`)**: end-to-end test that stages a prompt
   via `l3sf run` against a temp dir, lets the workflow reach the
   first gate, and asserts `tree <temp>` shows only the canonical
   files under `.scratch/`.

## Out of scope

- The `l3sf-to-spec` flow (`skills/l3sf-to-spec/SKILL.md:39`) passes
  `spec_path: 'spec.md'` to `l3sf-refine`. The engine-side resolution
  in `refine.ts:184` overrides this to `.scratch/<feature>/spec.md`
  on the emit pass, so the canonical file is correct, but the
  Sub-agent's tool loop may still write a stray the same way. Worth
  verifying in a follow-up ticket; this ticket fixes the engine seam
  that all paths share.
- Generalizing the fix to other role tools (triage, implement, etc.)
  that write to disk. Each role has its own prompt and tool surface;
  this ticket scopes to refine.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `4569164` (fix(engine): keep refine spec writes under .scratch/). The acceptance criteria were verified against the current tree.
