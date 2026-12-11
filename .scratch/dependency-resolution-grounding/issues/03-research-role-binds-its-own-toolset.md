# The research role binds its own toolset

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**Blocked by:** 01

**What to build:** The research sub-skill runs against the tools it documents. Today it does not. `research` is not a workflow role, so it has no tooling entry, so its subgraph cannot bind its own toolset, so it borrows the refine role's toolset, which declares neither the context7 tool nor the web search tool. The research role becomes a first-class workflow role with its own tooling entry, and its subgraph binds that entry.

**Live evidence (2026-10-20, L3SF repo `lib/engine/langgraph/roles.ts:7-15`):**

```ts
export const ROLES = [
  "triage", "refine", "implement", "ci", "review", "verify", "merge",
] as const;
```

`research` is absent. And `lib/engine/langgraph/role-tools.ts:22-32` mirrors that absence: the per-role tooling map has no `research` entry.

The consequence is at `lib/engine/langgraph/subgraphs/research.ts:80`:

```ts
bindRoleTools("refine", options.toolDeps, options.policyGate)
```

The research subgraph binds the refine role's declared tools, which are `read_file`, `search_files`, `search_content`, `apply_patch`, `write_file`, `skill_run`, `write_todo` (`skills/l3sf-refine/schemas.ts:35`). Neither `context7_query` nor `web_search` is among them. The research role's own tooling entry declares both, and the research role prompt instructs the model to call them, but that entry is only reachable when the subgraph is built without tool dependencies, which is the subgraph-only test path, not production.

**Root shape:** the research role was added to the workflow as a skill invoked through `skill_run` rather than as a workflow role, so it never got a role slot. Its subgraph needed a toolset, so it borrowed the nearest one. The borrow was silent: nothing asserted that the bound toolset matched the role's declared tooling.

**Fix (three parts, one home each):**

1. **Role vocabulary.** `research` joins the workflow role list.
2. **Tooling map.** The per-role tooling map gains a `research` entry carrying the research role's declared tools.
3. **Binding.** The research subgraph binds the research role. The borrow is removed.

**Acceptance criteria:**

1. The workflow role list includes `research`.
2. The per-role tooling map has an entry for every workflow role. A test asserts the map's key set equals the role list, so the next role added cannot inherit this defect.
3. The research role's tooling entry declares the context7 tool and the web search tool, matching the research role's own declared tooling.
4. The research subgraph binds the research role's declared tools. A test asserts the bound tool set contains the context7 tool.
5. The research subgraph's fallback path, the one taken when no tool dependencies are supplied, still binds the research role's tools rather than another role's.
6. The research subgraph still strips write-capable tools. The read-only invariant is unchanged.
7. The role model for the research role resolves. The research subgraph's model resolution is unchanged.
8. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- Adding `research` to the workflow role list widens the role vocabulary that the role prompt, the role tooling, and the skill registry each enumerate. The registry's mapping from skill name to role already exists and is unchanged.
- The research role runs as a sub-skill invoked through `skill_run` from refine. It does not become a dispatchable state-machine role. That is a separate question.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `b54b760` (fix(engine): the research role binds its own toolset (dependency-resolution-grounding/03)). The acceptance criteria were verified against the current tree.
