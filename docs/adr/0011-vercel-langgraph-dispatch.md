---
status: accepted
---

# In-process dispatch: LangGraph subgraphs instead of an opencode worker runtime

Every workflow role (triage, refine, implement, review, verify, merge, ci) runs
**in-process** as a LangGraph subgraph driven by the Vercel AI SDK; the
subprocess-carrier layer (`lib/engine/providers/`, the spawn pipeline, the
`--auto`/harness-env machinery, and the subprocess transient-failure retry
loop) is deleted. `runAgent({ role, ... })` dispatches by role straight into
the LangGraph subgraph, which drives its model slot (Vercel AI SDK language
model), calls typed tools, and returns the canonical Dispatch Envelope.
**OpenCode is off the runtime**: it survives only as the CLI the human runs
`l3sf tui` through.

This supersedes the "opencode as CLI worker" framing of ADR-0007 and the
subprocess retry pattern of ADR-0010. ADR-0009's distribution framing is
rewritten end to end (see Consequences (e)).

## Context

ADR-0007 ceded execution to a per-role subprocess (`opencode run --agent
l3sf-<role> --auto`), with the Engine as a typed shell around it. Tickets
04–10 migrated each role from that carrier to a LangGraph *subgraph* one at a
time, and ticket 11 added a Sqlite checkpointer, so by ticket 12 the carrier
survived only as the fallthrough for roles no subgraph covered yet. Each
remaining carrier holdover was a failure point that no longer had a reason to
exist:

1. **A subprocess for an in-process computation.** The workflow model feeds an
   LLM a rendered prompt and extracts an envelope; nothing about that requires
   an external binary, an argv contract, `--auto`, an idle-timeout watchdog, or
   a spawned opencode config env. The subprocess added a fork/exec seam whose
   only behavior was to transport a prompt in and an envelope out.
2. **Two model-resolution paths.** The carrier resolved the worker binary via
   env/registry; each subgraph already resolved its own model via
   `getModel(role)` (ticket 04+). Keeping both meant two "not found" failure
   modes (`OPENCODE_BIN_NOT_FOUND`, `SPAWN_FAILED`-on-binary) for one concept.
3. **A retry loop around a layer that could not retry.** ADR-0010's backoff
   loop (`TIMEOUT` / `RATE_LIMITED` retries) existed to cushion LLM flakiness
   of the *subprocess*. With the subgraph as the driver the loop is not
   deleted — it moved to where the call happens: `lib/engine/langgraph/
   transient-retry.ts` wraps each subgraph's `plan`/`toolLoop` model call
   (spec Implementation Decision 10: retries happen *inside* the tool-loop
   node, not at the subgraph level). What is gone is the dispatcher-level
   loop; model selection and extraction live in `lib/ai` / the replay seams.
4. **Workspace construction happened too late.** Carrier-era workspace
   isolation built the worker cwd *at spawn time*; post-ticket-12 the same
   construction (read `l3sf.config.json` → policy gate → `LocalWorkspace` or
   `<L3SF_HOME>/.worktrees/<feature>/<NN>/`) had to move onto the subgraph path
   so per-role tool loops are rooted in the ticket's working tree.

## Decision

`lib/engine/dispatch.ts:runAgent` is a role→subgraph router:

- `role === "planner"` → the planner subgraph (an exerciser, no bundled role
  prompt; `prompt` is required), returning its flat `FlattenedEnvelope`.
- each of the seven workflow roles → its subgraph (`build{Triage,Refine,
  Implement,Review,Verify,Merge,Ci}Subgraph`), returning the canonical
  `Envelope` its emit node produced.
- any other role → a typed refusal: `DispatchError("SPAWN_FAILED", role,
  "no LangGraph subgraph carrier registered for role '…'")` naming the known
  roles. (The refused role never reaches prompt resolution.)

The layered runtime is:

```
Engine (bin/l3sf.ts + lib/engine/verbs + lib/engine/dispatch.ts)
  → LangGraph subgraph per role (lib/engine/langgraph/subgraphs/<role>.ts)
    → Vercel AI SDK language model (lib/ai/provider.ts getModel(role),
      resolvable to a replay cassette via L3SF_REPLAY_ENVELOPE / REPLAY_SCRIPT)
      → typed tools (roleTools from .opencode/skills/<role>/tools-bind.ts)
        → plain TypeScript services (seams: Repository, ArtifactStore,
          Workspace, policy gate)
```

Decisions locked in this migration, with rationale:

- **Top-level graph scope per role.** Each role is its own subgraph built at
  dispatch time and invoked with the rendered prompt; there is no single
  mega-graph spanning the workflow. Rationale: roles are independent service
  boundaries with different tools/retry budgets/emit shapes; a per-role graph
  keeps the checkpointer, replay, and testing seams per-role (tickets 04–10)
  and avoids a shared graph schema coupling all roles' state.
- **Sqlite checkpointer (ticket 11).** `SqliteSaver` from `@langchain/
  langgraph-checkpoint` persists each ticket's run under threadId
  `<feature>-<NN>`; real resume = `interrupt()` + `Command({resume: …})` on the
  same thread; crash replay re-invokes all nodes. Rationale: durable,
  resumable, and file-locked (closed after dispatch when the dispatcher owns
  it) without an external service.
- **OpenCode off the runtime.** The production dispatch admits no spawn, no
  provider, no OPENCODE_* env, no `--auto`. OpenCode remains the human-facing
  CLI: `l3sf tui` launches it for the operator, and `.opencode/plugins/
  l3sf-gate.ts` (shipped into human tui configs) enforces the per-role policy
  tables against `L3SF_ROLE`. Rationale: the workflow engine is a TypeScript
  program; the human's tool choice is orthogonal to it.
- **Deterministic CI.** The `ci` subgraph runs the inline CI recipe against
  the ticket's implementation commit with no LLM in the loop — `getModel` is
  never consulted on the ci path (ticket 10). Rationale: a merge-gate must not
  depend on model nondeterminism.
- **Native CodingAgent.** The typed worker interface (`lib/engine/seams/
  coding-agent.ts`) is a plain TypeScript service with `run()` / capability
  methods — not a wrapper around the opencode provider. Rationale: the carrier
  abstraction existed to swap backends; there is no backend to swap anymore.

Role prompts move into the engine as the single canonical source:
`lib/engine/langgraph/prompts/l3sf-<role>.md` (git-renamed from `agents/`),
with `ROLE_PROMPT_SEARCH_DIRS` bundle-first. `agents/l3sf-<role>.md` and the
`.opencode/agents/` symlink layout are retired to single-line pointers under
`agents/.retired/`.

## Cross-references

- **ADR-0007** — this ADR supersedes its "opencode as CLI worker" execution
  model; the Engine-owned state machine, audit log, and typed decision
  procedure it established are unchanged.
- **ADR-0008** — the Dispatch Envelope contract is unchanged; the subgraph
  emit nodes now produce it in-process (extraction/validation still
  `ENVELOPE_EXTRACTION_FAILED` / `ENVELOPE_VALIDATION_FAILED`).
- **ADR-0009** — its "single-install Harness" framing survives but the install
  ships Engine + LangGraph subgraphs + plain TS services (see Consequences (e)).
- **ADR-0010** — its *subprocess* retry loop is retired: `TIMEOUT` and
  `RATE_LIMITED` are no longer `DispatchErrorCode`s. The retry pattern
  survives where the model call lives: each workflow subgraph wraps its
  `plan`/`toolLoop` node in `lib/engine/langgraph/transient-retry.ts`
  (exponential backoff 5s → 10s → 20s, 3 attempts; spec Implementation
  Decision 10). Model-level resilience beyond retrograde node retries is owned
  by the model/replay seams, not the dispatcher.

## Considered options

- *Keep the provider/spawn carrier for roles without a subgraph* — rejected:
  by ticket 12 every role had a subgraph; the carrier's only remaining purpose
  was refusing unknown roles, which a typed `SPAWN_FAILED` refuses better.
- *Single workflow mega-graph* — rejected: couples all roles' state schemas and
  defers the CI-without-model invariant to subgraph selection.
- *Whole-process retry around `runAgent`* — rejected: retrying without knowing
  which model step failed masks systematic model bugs (ADR-0010's own
  rationale against masking) and doubles latency on every transient.

## Consequences

- **(a)** The runtime has exactly one execution path: in-process LangGraph
  subgraphs. There is no second model-resolution path, no binary lookup, no
  spawn env, no idle watchdog.
- **(b)** Unknown roles get a deterministic typed refusal (`SPAWN_FAILED`)
  instead of a fallthrough to a binary carrier.
- **(c)** Workspace isolation (ticket 12) is built inside the dispatcher
  (`resolveDispatchWorkerCwd`) and becomes the subgraph's `cwd` — `l3sf.config
  .json` `workspace.kind: "local" | "worktree"` governs where every workflow
  role's tool loops run.
- **(d)** Replay determinism improves: the cassette/env replay seams replace
  mock worker binaries, and dispatch-level tests drive the subgraph directly.
  The pre-migration contract tests were *migrated*, not kept byte-identical:
  `dispatch.test.ts` / `dispatch-harness.test.ts` / `spawn.test.ts` /
  `opencode.test.ts` were rewritten or folded into the subgraph-driven suite
  (see ADR-0011 amendment, 2026-09) to assert the same external CLI-seam
  contract — envelope in, `Status:` + `## Audit` out — through the new path.
- **(e)** ADR-0009's "single-install harness" framing is now **"single-install
  Engine + LangGraph subgraphs + plain TS services"**. The install ships
  `bin/`, `lib/`, `lib/engine/langgraph/{prompts,subgraphs}/`, the seam
  services, `.opencode/skills/` (runtime + forks), and `tui` support — not
  worker agents or an opencode config dir for spawning. Its E1/E2/E4
  opencode-integration probes are retired observations; E3 (`L3SF_HOME`
  symlink hygiene) remains engine behavior.
- **(f)** OpenCode is the human's CLI/IDE of choice, with no role in the
  workflow runtime: humans drive `l3sf tui`, `l3sf answer-gate`, and read-only
  verbs; every transition a worker proposes still flows through the Engine's
  typed decision procedure (ADR-0007).