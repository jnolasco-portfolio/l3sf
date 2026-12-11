---
status: accepted
---

# `write_todo` tool for multi-step work tracking

L3SF's agent-visible tool surface (`lib/engine/seams/tools.ts`, spec ID #16) gains a `write_todo` tool that lets a sub-agent plan and track multi-step work inside a single tool-loop run. The tool owns an in-memory list with a single-`in_progress` invariant enforced in the seam, not the model. Five role subgraphs (`implement`, `refine`, `review`, `verify`, `research`) bind it. Triage and the deterministic roles (`merge`, `ci`) do not.

## Context

When a sub-agent receives a multi-step task, it tends to start several things, finish none, and explain what it was about to do. The model needs a structured task list with a rule it cannot argue with: only one item is in progress at a time. The existing tool surface (read/search/patch/commit/skill_run) has no such tool.

`write_todo` mirrors the Vercel AI Academy's `createTodoTool` lesson (`add` / `start` / `complete` / `list`) and Anthropic's `TodoWrite`. L3SF targets multiple LLM providers (Anthropic, OpenAI, local), so a custom in-L3SF tool is the right shape: provider-agnostic, fits the existing `TOOL_CATALOG` contract, and is wired through the same `wiredToolCatalog` path the other tools use.

## Decision

### New tool

`write_todo` joins `TOOL_NAMES` and `TOOL_CATALOG` in `lib/engine/seams/tools.ts`.

- **Input**: `{ action: "add" | "start" | "complete" | "list", id?: string, description?: string }`.
- **Output**: a text summary the model sees ("Added: [abc12345] ...", "Started: ...", "Completed: ...", or a multi-line `[state] id: description` list).
- **Description**: WHEN TO USE / WHEN NOT TO USE clauses cribbed from the Vercel academy text. The single-active rule is part of the description AND enforced in `execute`.

### Single-active invariant — enforced in the seam, not the prompt

`TodoStore.start` throws `TodoAlreadyInProgressError(activeId, activeDescription)` when another item is already `in_progress`. The tool's `execute` propagates the error; the `ToolLoopAgent` sees a recoverable tool failure and the model completes the active item before starting the next. The Vercel academy lesson calls this "the load-bearing part" of the pattern; the model will violate the rule if it is only documented.

### In-memory, per-run, discarded on end

`TodoStore` is constructed once per dispatch by `resolveDispatchSurface` (`lib/engine/dispatch.ts`) and lives only for the duration of the subgraph run. Deliberately not persisted to `ArtifactStore`, deliberately not shared across roles or rerun attempts. A long-lived list across sessions becomes a junk drawer of stale `in_progress` items the model has no memory of starting.

### Wired into 5 of 6 multi-step roles

| Role | Binds `write_todo`? | Why |
|---|---|---|
| `implement` | yes | TDD cycle has 5+ ordered steps (red → green → verify → commit → emit); the most common failure mode is starting several tests and finishing none. |
| `refine` | yes | research → lift → write 18 sections → embed research → emit. |
| `review` | yes | per-dimension review pass; easy to drop a finding. |
| `verify` | yes | per-AC verify loop; easy to skip a criterion. |
| `research` | yes | four collection buckets in the `ResearchArtifact` envelope map cleanly to todo items. |
| `triage` | no | single-step decision; the WHEN-NOT-TO-USE guidance covers it. |
| `merge`, `ci` | no | deterministic subgraphs, no model call. |

The wiring is a one-line addition to each `RoleTooling` (`skills/l3sf-<role>/schemas.ts`). `role-tools.ts` reads from each `RoleTooling` and needs no change.

### No new state, no new dispatch entry, no new transition

The tool is internal to the tool loop. Nothing it produces crosses the dispatch boundary; it does not appear in the envelope, the audit log, or `TICKET_STATES`. Per ADR-0005's phase-1-main-path-only principle.

### No prompt changes

The tool's description (WHEN TO USE / WHEN NOT TO USE) is the steer. The role subgraphs' `TOOL_LOOP_PROMPT` constants are unchanged. Roles that don't bind `write_todo` (triage, merge, ci) never see the tool, so the description does not need a role-specific carve-out.

## Consequences

- **New seam** at `lib/engine/seams/todo-store.ts` (`TodoStore` + `TodoAlreadyInProgressError` + `TodoNotFoundError` + `TodoMissingDescriptionError`).
- **New `TOOL_NAMES` entry** in `lib/engine/seams/tools.ts`: `write_todo`. `TOOL_CATALOG.write_todo` carries the description and Zod schema. `wiredToolCatalog.write_todo` closes over `deps.todoStore`.
- **New `ToolDeps` field** `todoStore: TodoStore`. `resolveDispatchSurface` constructs a fresh one per dispatch.
- **Five `RoleTooling` updates**: `l3sf-implement`, `l3sf-refine`, `l3sf-review`, `l3sf-verify`, `l3sf-research` each gain `write_todo` in their declared tool subset. `l3sf-triage` and `l3sf-merge` unchanged.
- **New tests** at `tests/engine/seams/todo-store.test.ts` and additions to `tests/engine/seams/tools.test.ts` and `tests/engine/langgraph/wired-tools.test.ts`.
- **No new state, no new transition, no new dispatch table entry.**
- **No persistence** — `ArtifactStore` is not touched.

## Considered alternatives

- **Provider-bundled `TodoWrite` (Anthropic's built-in).** Rejected: only available on Claude 3.x / Opus 4 / Sonnet 4-4.6 / Haiku 4.5 (off by default on newer Claude). L3SF targets multiple providers. A custom in-L3SF tool is provider-agnostic and fits the existing `TOOL_CATALOG` contract.
- **Sub-agent `TaskCreate` / `TaskUpdate` / `TaskList`.** Rejected: same provider-scope concern. Also: spawning a sub-agent for a todo list is over-engineering — the list is for the *current* agent's planning, not a sub-task graph.
- **Persistent todo list (snapshot to `ArtifactStore` on run end).** Rejected: the Vercel academy lesson calls this out as a junk-drawer risk. The list is for the current run; the audit log already records the final envelope. If we later want a `todo_log` artifact, the `TodoStore.list()` snapshot is one method call away.
- **Single tool for all 6 roles + ci.** Rejected: triage is single-step (no value); merge/ci are deterministic (no model call). Binding a tool the model never uses dilutes the WHEN-NOT-TO-USE guidance.
- **No seam enforcement; description-only single-active rule.** Rejected: the model will race through items. The seam-enforced invariant is cheap and survives a model that skips the description.

## Future

- **Dependencies between items** (`dependsOn: string[]` per item, `start` rejects when a dep is `pending` or `in_progress`). The Vercel academy lesson notes this as a natural extension. Out of scope here; the simple linear list is the right starting point.
- **Observability hook** — wire `TodoStore.list()` into a `todo_log` artifact on run end if downstream debugging ever needs the full plan trail. Out of scope here.
- **Per-role steer in `TOOL_LOOP_PROMPT`** — if a particular role's tool-loop keeps ignoring the WHEN TO USE / WHEN NOT TO USE guidance, add a one-line hint to that role's prompt. Out of scope; the description is the steer for now.

## Supersedes

None.
