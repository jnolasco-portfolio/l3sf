// Dispatch primitive — the only path a verb handler takes to invoke a Sub-agent
// (spec ID #11, #14–#17; ticket 02; ADR-0008 + ADR-0011). `runAgent({ role,
// promptArgs, ... })` routes the role to its LangGraph subgraph
// (`lib/engine/langgraph/subgraphs/`), invokes it in-process, and returns the
// typed envelope the subgraph's emit node produced. Every role — planner plus
// the seven workflow roles (triage, refine, implement, review, verify, merge,
// ci) — is subgraph-driven; there is no subprocess carrier (the opencode
// `LocalProvider` and the `--auto` / harness-env spawn surface were retired
// with ticket 13 / ADR-0011).
//
// Rendered prompt shape:
//   <role prompt from lib/engine/langgraph/prompts/dsf-<role>.md (the bundled
//   role prompt), or the `prompt` override>
//   + <promptArgs: the rendered context block>
//
// Parse phase: the subgraph's tool loop uses `Output.object({ schema:
// DispatchEnvelopeSchema })`, so the model returns a typed envelope directly —
// there is no `<agent_result>` text extraction and no envelope-instruction
// text appended to the prompt.
//
// Workspace (ticket 12): each workflow-role branch constructs the call's typed
// working surface — `LocalWorkspace` rooted at the dispatch `cwd` (default) or
// `WorktreeWorkspace` at `<DSF_HOME>/.worktrees/<feature>/<NN>/` when
// `dsf.config.json` `workspace.kind` is `worktree` and a per-ticket scope is
// provided — and passes the workspace path as the subgraph's `cwd`, so the
// per-role tool loops are rooted inside the ticket's working tree.
//
// Failure modes (raised as `DispatchError` with one of the documented codes):
//   - SPAWN_FAILED           — the subgraph could not resolve a model, produced
//                              no envelope, or the role has no registered
//                              subgraph carrier (unknown role)
//   - ENVELOPE_EXTRACTION_FAILED — retained for the deterministic replay path
//                                  (merge/ci) where a malformed replay JSON is
//                                  surfaced
//
// LLM-driven roles no longer raise extraction/validation codes (parse phase): the
// tool-loop node parses the model emission with `Output.object({ schema:
// DispatchEnvelopeSchema })` and the post-parse contract validators, and any
// failure throws inside the subgraph. The two terminal tool-loop paths raise
// typed codes (ticket 01, qa-e2e-quick-2026-10-19): step-ceiling/write_todo
// exhaustion as `TOOL_LOOP_BUDGET_EXHAUSTED` and un-repairable parse failure
// as `ENVELOPE_PARSE_FAILED`. The dispatch verb surfaces those two verbatim
// in refusals and maps every other DispatchError code (and plain throws) to
// `DISPATCH_FAILED` (see lib/engine/verbs/dispatch.ts). Former codes
// `ENVELOPE_VALIDATION_FAILED` and `RATE_LIMITED` were pruned in the parse phase —
// schema failures surface via the tool-loop throw and rate limiting is handled
// by `withTransientRetry` at the model-call site (lib/engine/langgraph/
// transient-retry.ts).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";

import {
  type Envelope,
  type FlattenedEnvelope,
} from "./envelope.ts";
import { resolveDsfHome } from "./dsf-home.ts";
import { buildDispatchWorkspace } from "./seams/workspace/factory.ts";
import { PinnedCheckoutWorkspace } from "./seams/workspace/pinned.ts";
import { defaultPolicyGate, type PolicyGate } from "./seams/policy-gate.ts";
import { LocalArtifactStore } from "./seams/artifact-store/local.ts";
import { loadSkill } from "./seams/skill-registry.ts";
import { ensureRuntimeSkillExecutorsWired } from "./langgraph/skill-executors.ts";
import { readDsfConfig } from "./dsf-config.ts";
import type { ArtifactStore } from "./seams/artifact-store.ts";
import type { ToolDeps } from "./seams/tools.ts";
import type { Workspace } from "./seams/workspace.ts";
import { TodoStore } from "./seams/todo-store.ts";
import { createContext7Client } from "./seams/context7.ts";
import { createBraveSearchClient } from "./seams/web-search.ts";
import { GitRepository } from "./seams/repository/local.ts";
import type { MergeStrategy } from "../merge-analysis.ts";
import { buildPlannerSubgraph } from "./langgraph/subgraphs/planner.ts";
import { buildTriageSubgraph } from "./langgraph/subgraphs/triage.ts";
import { opencodeCarrierEnabled, runOpencodeDispatch } from "./opencode-carrier.ts";
import { buildRefineSubgraph } from "./langgraph/subgraphs/refine.ts";
import { buildImplementSubgraph } from "./langgraph/subgraphs/implement.ts";
import { buildReviewSubgraph } from "./langgraph/subgraphs/review.ts";
import { buildVerifySubgraph } from "./langgraph/subgraphs/verify.ts";
import { buildMergeSubgraph } from "./langgraph/subgraphs/merge.ts";
import { buildCiSubgraph } from "./langgraph/subgraphs/ci.ts";
import { buildResearchSubgraph } from "./langgraph/subgraphs/research.ts";
import { withInvocationUserTurn } from "./langgraph/role-prompt-sections.ts";
import { researchArtifactEnvelope } from "./research-artifact.ts";
import { buildCheckpointer, type CheckpointerHandle } from "./langgraph/checkpointer.ts";
import { resolveReplayModel, resolveReplayEnvelope } from "./replay-cassette.ts";
import { getModel } from "../ai/provider.ts";

// The engine-local view of a resolved model slot (spec US2): the concrete v4
// language model the provider builds (`getModel` in lib/ai). Referenced by
// inference so this module never imports the Vercel AI SDK — the subgraph
// builders (lib/engine/langgraph/) are the only engine code that does.
// Replay-cassette stubs are v4-shaped and match this type.
type ResolvedRoleModel = ReturnType<typeof getModel>;

// `DispatchError` lives in `./dispatch-error.ts` (leaf module) so the typed
// tool loop can throw it without a circular import; imported here for this
// module's own throw sites and re-exported so
// `import { runAgent, DispatchError } from ".../engine/dispatch.ts"` keeps
// resolving for every existing call site.
import { DispatchError, type DispatchErrorCode } from "./dispatch-error.ts";
export { DispatchError, type DispatchErrorCode } from "./dispatch-error.ts";

export interface RunAgentInput {
  // The Sub-agent role. Picks the LangGraph subgraph and the bundled role
  // prompt file.
  role: string;
  // Overrides the bundled role prompt (`lib/engine/langgraph/prompts/dsf-<role>.md`).
  // When provided, the dispatch primitive skips the file read and concatenates
  // this string directly with promptArgs. Use `prompt` to keep a fixture (e.g.
  // canned envelopes) decoupled from the on-disk prompt file.
  prompt?: string;
  // The rendered context block the Orchestrator hands to the worker (ticket
  // body, current state, audit trail summary, etc.). Appended after the role
  // prompt. Optional — verb handlers without a context block pass undefined.
  promptArgs?: string;
  // Working directory the dispatch resolves the config from (the ticket's
  // repo). The subgraph itself receives the workspace path (`workspace.path`)
  // as its `cwd`; the role prompt resolves from the bundle regardless.
  cwd?: string;
  // Per-call override for `DSF_HOME`. Production callers leave this undefined;
  // the dispatch primitive resolves DSF_HOME from `bin/dsf.ts`'s
  // `import.meta.url` at startup (T07). Tests pass a fixed path so the harness
  // env is deterministic.
  dsfHomeOverride?: string;
  // Per-call model override for subgraph-driven roles. Production callers
  // leave this undefined and the subgraph resolves its model via
  // `lib/ai/provider.ts:getModel(role)`. Tests inject a stub model to drive
  // the subgraph without a network (or set a replay cassette).
  model?: ResolvedRoleModel;
  // Per-call Repository seam override (ticket 09). The deterministic merge
  // subgraph needs a Repository to run `git merge`. Production callers
  // leave this undefined and the dispatch primitive resolves the repo
  // from the workspace; tests inject a stub.
  repository?: import("./seams/repository.ts").Repository;
  // Merge-role-only branch context (ticket 09). When undefined, the merge
  // branch derives the source from `ticketScope` (`feat/<feature>/<NN>`) and
  // lets the Repository fall back to the configured/current branch as target.
  sourceBranch?: string;
  targetBranch?: string;
  // The commit the human merge approval references — the implementation
  // commit recorded by the ticket's last T11 event. Production callers (the
  // dispatch verb) pass the audit-derived pin; tests pass a literal.
  approvedCommitSha?: string;
  // The absolute path of the ticket this dispatch is about. The
  // `append_audit` tool writes the role's note into that ticket's audit
  // trail through the engine's own writer. Undefined when the dispatch is
  // not about a ticket.
  ticketPath?: string | null;
  // The dispatch's audit event-id generator, so the rows the role writes
  // through `append_audit` share the dispatch's event-id sequence.
  generateEventId?: () => string;
  // The commit the dispatch must execute against, when the dispatch's
  // commands have to describe a specific tree. The dispatch primitive then
  // roots the workspace in a checkout of that commit instead of the working
  // tree, so a file the working tree carries and the commit does not is
  // invisible to the dispatch. Used by the verify dispatch and the CI gate
  // (ticket `implementation-ground-truth/04`).
  pinnedCommitSha?: string | null;
  // The authorized merge strategy. Defaults to `merge`.
  mergeStrategy?: MergeStrategy;
  // Merge-record context for the T28 audit binding. Production callers (the
  // dispatch verb) pass the artifact ids resolved from the ticket's audit
  // trail (last T18/T20/T26 events) so the merge record carries the real
  // approval evidence; tests omit it and the record falls back to placeholders.
  mergeRecordCtx?: {
    readonly ticket_id: string;
    readonly review_artifact_id: string;
    readonly verification_artifact_id: string;
    readonly human_approval_id: string;
  };
  // Per-call Sqlite checkpointer override (ticket 11). Production callers
  // leave this undefined and the dispatch primitive builds a checkpointer
  // from <DSF_HOME>/.runs/runs.db via `buildCheckpointer()`. Tests inject a
  // temp-dir-backed checkpointer.
  checkpointer?: import("./langgraph/checkpointer.ts").CheckpointerHandle;
  // Per-call threadId override (ticket 11). LangGraph persists the run
  // state under this key so a crashed process can resume by re-invoking
  // with the same threadId. Production callers derive this from
  // `<feature>-<NN>`; tests pass a literal.
  threadId?: string;
  // Per-ticket scope (ticket 12). When `dsf.config.json` `workspace.kind` is
  // "worktree", the dispatch constructs a `WorktreeWorkspace` at
  // `<DSF_HOME>/.worktrees/<feature>/<NN>/` for the call so the worker cannot
  // write outside its ticket's working tree. Production callers derive this
  // from the ticket path; tests pass a literal.
  ticketScope?: { readonly feature: string; readonly nn: string };
  // Refine-only T06 round count (ADR-0020). The dispatch computes this from
  // the ticket's audit log (`auditEvents.filter(T06).length + 1`) and passes
  // it to the Refine subgraph; the emit node stamps it onto the spec.md
  // frontmatter as `iter` so the spec-probe seam can match the on-disk file's
  // iter against the dispatch's current iter on a subsequent T06. Refine
  // ignores it for any other role.
  currentIter?: string;
}

const ROLE_PROMPT_FILENAME = (role: string): string => `dsf-${role}.md`;
// Ticket 13 (ADR-0011): the bundled role prompts live in the engine at
// `lib/engine/langgraph/prompts/` — the only canonical location after the
// opencode-era `agents/` + `.opencode/agents/` layouts were retired
// (forks that still ship the pre-0011 layout must re-home to the bundle).
const ROLE_PROMPT_SEARCH_DIRS = ["lib/engine/langgraph/prompts"] as const;

// The role prompt lookup walks up from `DSF_HOME` (the resolved install root;
// T07) looking for the first directory that contains a `package.json` — the
// "package root" that ships the bundled role prompts. The search dirs
// (`lib/engine/langgraph/prompts/`, plus the retired legacy layouts) are then
// resolved relative to that root. This makes the dispatch verb's
// `--cwd=<tempdir>` flag work when invoked from a per-ticket scratch
// directory — the role prompt still resolves to the harness's bundled prompts
// even though the ticket repo lives elsewhere. `DSF_HOME` is preferred over
// `process.cwd()` so a symlinked install (E3) resolves correctly.

function findPackageRoot(dsfHome: string): string {
  let dir = resolvePath(dsfHome);
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolvePath(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolvePath(dsfHome);
}

function readRolePrompt(role: string, cwd: string | undefined, dsfHome: string): string {
  const workerCwd = cwd ?? process.cwd();
  const packageRoot = findPackageRoot(dsfHome);
  const searchRoots = [
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(dsfHome, d)),
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(workerCwd, d)),
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(packageRoot, d)),
  ];
  for (const root of searchRoots) {
    const candidate = resolvePath(root, ROLE_PROMPT_FILENAME(role));
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // try the next root
    }
  }
  throw new DispatchError(
    "SPAWN_FAILED",
    role,
    `role prompt file not found: looked for ${ROLE_PROMPT_FILENAME(role)} under ` +
      `${ROLE_PROMPT_SEARCH_DIRS.join(", ")} starting at '${workerCwd}' ` +
      `(DSF_HOME: '${dsfHome}', package root: '${packageRoot}')`,
  );
}

function renderPrompt(
  input: RunAgentInput,
  cwd: string | undefined,
  dsfHome: string,
): string {
  const rolePrompt =
    input.prompt !== undefined ? input.prompt : readRolePrompt(input.role, cwd, dsfHome);
  const context = input.promptArgs ?? "";
  const trimmedContext = context.trim().length === 0 ? "" : `\n\n${context}`;
  return `${rolePrompt}${trimmedContext}`;
}

// The planner branch returns the flat `FlattenedEnvelope` its emit node
// produces (the planner is not a workflow role — it is a standalone runtime
// exerciser, see subgraphs/planner.ts); every workflow role keeps returning
// the canonical `Envelope`. The overload lets callers with a literal
// `role: "planner"` see the flattened type without disturbing the union that
// the existing tests and verb handlers consume (which stay on `Envelope`).
export async function runAgent(input: RunAgentInput & { role: "planner" }): Promise<FlattenedEnvelope>;
export async function runAgent(input: RunAgentInput): Promise<Envelope>;
export async function runAgent(input: RunAgentInput): Promise<Envelope | FlattenedEnvelope> {
  // Ensure the skill registry's execute bodies are the subgraph adapters
  // (idempotent) so any `skill_run` tool call composes a live subgraph
  // instead of the registered stub.
  ensureRuntimeSkillExecutorsWired();

  if (input.role === "planner") {
    return runPlannerSubgraph(input);
  }
  if (input.role === "triage") {
    return runTriageSubgraph(input);
  }
  if (input.role === "refine") {
    return runRefineSubgraph(input);
  }
  if (input.role === "implement") {
    return runImplementSubgraph(input);
  }
  if (input.role === "review") {
    return runReviewSubgraph(input);
  }
  if (input.role === "verify") {
    return runVerifySubgraph(input);
  }
  if (input.role === "merge") {
    return runMergeSubgraph(input);
  }
  if (input.role === "ci") {
    return runCiSubgraph(input);
  }
  if (input.role === "research") {
    return runResearchSubgraph(input);
  }

  // Ticket 13 (ADR-0011): the subprocess carrier is retired — there is no
  // provider binding for unregistered roles anymore. Unknown roles are
  // refused with a typed `SPAWN_FAILED` DispatchError instead of silently
  // falling through to a binary carrier.
  throw new DispatchError(
    "SPAWN_FAILED",
    input.role,
    `no LangGraph subgraph carrier registered for role '${input.role}' — the ` +
      "subprocess carrier was retired with ticket 13 / ADR-0011; known roles: " +
      "planner, triage, refine, implement, review, verify, merge, ci, research",
  );
}

// Ticket 11: build (or reuse) the per-invocation Sqlite checkpointer, run the
// subgraph, and — when the dispatch primitive built the checkpointer itself —
// close it afterwards so the Sqlite file lock is released. Caller-injected
// checkpointers (tests, resumable orchestration) are owned by the caller: the
// dispatch primitive never closes those.
async function runWithCheckpointer<T>(
  input: RunAgentInput,
  run: (checkpointer: CheckpointerHandle) => Promise<T>,
): Promise<T> {
  const ownsCheckpointer = input.checkpointer === undefined;
  // Root the default checkpointer at the SAME dsfHome the dispatch resolved
  // (input.dsfHomeOverride or DSF_HOME), so the Sqlite DB always lands at
  // `<DSF_HOME>/.runs/runs.db` — never at process.cwd().
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const checkpointer = input.checkpointer ?? buildCheckpointer({ dsfHome });
  try {
    return await run(checkpointer);
  } finally {
    if (ownsCheckpointer) {
      checkpointer.close();
    }
  }
}

// Planner branch: builds the planner subgraph, drives it with the rendered
// prompt, and returns the flat envelope its emit node produced. The planner
// is an exerciser, not a workflow role — callers pass a `prompt` (there is no
// bundled `dsf-planner.md` role prompt to fall back on). Like the workflow
// roles it runs without a subprocess carrier (ADR-0011).
async function runPlannerSubgraph(input: RunAgentInput): Promise<FlattenedEnvelope> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildPlannerSubgraph({
      model: input.model,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `planner-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "planner",
        "planner subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

// Ticket 12 + 13: every workflow-role branch constructs the call's typed
// working surface before its subgraph runs. The dispatch resolves
// `dsf.config.json` from the ticket's repo (`input.cwd`), applies the default
// policy gate, and builds a `LocalWorkspace` (rooted at `cwd`) or — when the
// config says `workspace.kind: "worktree"` and a per-ticket scope is present —
// a `WorktreeWorkspace` at `<DSF_HOME>/.worktrees/<feature>/<NN>/`. The
// workspace path becomes the subgraph's `cwd`, so the per-role tool loops are
// rooted inside the ticket's working tree. The workspace runner is the real
// `spawn.run` (the carrier's per-call `spawner` override was retired with
// ticket 13). This is the same construction the carrier previously did per
// spawn, now on the subgraph path.
//
// `resolveDispatchSurface` is the one construction point for the whole
// per-call surface: the workspace instance (previously discarded after
// reading `.path`), the artifact store rooted at `<DSF_HOME>/.artifacts/`,
// and the configured policy gate all flow into the subgraph's `toolDeps` so
// the per-role tool loops execute real Workspace/ArtifactStore bodies.
export interface DispatchSurface {
  readonly cwd: string;
  readonly dsfHome: string;
  readonly workerCwd: string;
  readonly workspace: Workspace;
  // The configured base branch (from `dsf.config.json` `workspace.baseBranch`).
  // `undefined` when unconfigured — the Repository falls back to the repo's
  // current branch, then `main`.
  readonly baseBranch: string | undefined;
  readonly artifactStore: ArtifactStore;
  readonly policyGate: PolicyGate;
  readonly toolDeps: ToolDeps;
  // Removes the pinned checkout when the dispatch is over. Null when the
  // dispatch did not run in one.
  readonly cleanup: (() => Promise<void>) | null;
}

/**
 * Runs a dispatch against a resolved surface and releases the surface's
 * resources afterwards — including a pinned checkout, which must not be
 * left behind in the target repository.
 */
async function withDispatchSurface<T>(
  input: RunAgentInput,
  run: (surface: DispatchSurface) => Promise<T>,
): Promise<T> {
  const surface = await resolveDispatchSurface(input);
  try {
    return await run(surface);
  } finally {
    if (surface.cleanup !== null) {
      await surface.cleanup();
    }
  }
}

async function resolveDispatchSurface(input: RunAgentInput): Promise<DispatchSurface> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const config = readDsfConfig(cwd);
  const policyGate = defaultPolicyGate(config?.policy);
  // A pinned commit means the dispatch's commands must describe that
  // commit's tree, not the working tree's. The checkout carries exactly
  // the commit's files, so a file the working tree carries and the commit
  // does not is invisible here.
  const pinnedSha = input.pinnedCommitSha ?? null;
  let workspace: Workspace;
  let cleanup: (() => Promise<void>) | null = null;
  if (pinnedSha !== null && pinnedSha.trim().length > 0) {
    const pinned = await PinnedCheckoutWorkspace.create({
      repoDir: cwd,
      sha: pinnedSha,
      dsfHome,
      policyGate,
      config: config?.workspace,
    });
    if (pinned !== null) {
      workspace = pinned;
      cleanup = async () => {
        await pinned.remove();
      };
    } else {
      // Not a git repository: there is no pinned commit to enforce, so the
      // dispatch proceeds against the working tree.
      workspace = await buildDispatchWorkspace({
        cwd,
        dsfHome,
        workspaceConfig: config?.workspace,
        policyGate,
        ticketScope: input.ticketScope,
      });
    }
  } else {
    workspace = await buildDispatchWorkspace({
      cwd,
      dsfHome,
      workspaceConfig: config?.workspace,
      policyGate,
      ticketScope: input.ticketScope,
    });
  }
  const artifactStore = new LocalArtifactStore({ root: join(dsfHome, ".artifacts") });
  // Fresh per-dispatch todo list (ADR-0019): the `write_todo` tool backs
  // onto an in-memory store that lives only for the duration of one
  // subgraph run. Deliberately not shared across roles or rerun attempts —
  // a long-lived list becomes a junk drawer of stale `in_progress` items.
  const todoStore = new TodoStore();
  // The external-lookup clients backing `context7_query` and `web_search`
  // (ADR-0017). Resolved once per dispatch so a credential read does not
  // repeat per tool call, and so a missing credential surfaces as a typed
  // tool result rather than a crashed dispatch.
  const context7Client = createContext7Client();
  const webSearchClient = createBraveSearchClient();
  return {
    cwd,
    dsfHome,
    workerCwd: workspace.path,
    workspace,
    baseBranch: config?.workspace?.baseBranch,
    artifactStore,
    policyGate,
    cleanup,
    toolDeps: {
      workspace,
      artifactStore,
      skills: { loadSkill },
      todoStore,
      context7Client,
      webSearchClient,
      ticketPath: input.ticketPath ?? null,
      ...(input.generateEventId !== undefined
        ? { generateEventId: input.generateEventId }
        : {}),
      actorId: input.role,
    },
  };
}

// Back-compat accessor for the deterministic branches (merge/ci) that only
// need the workspace path for their subgraph `cwd`.
async function resolveDispatchWorkerCwd(input: RunAgentInput): Promise<string> {
  return (await resolveDispatchSurface(input)).workerCwd;
}

// Triage branch (ticket 04): the first workflow role to migrate off the
// subprocess carrier. A triage dispatch builds the triage LangGraph subgraph
// (`lib/engine/langgraph/subgraphs/triage.ts`), drives it with the rendered
// prompt, and returns the canonical envelope its emit node produced. No
// provider, no env injection, no spawn — the replay seams (REPLAY_SCRIPT /
// DSF_REPLAY_ENVELOPE) feed the subgraph's model slot instead of a mock
// worker binary.
async function runTriageSubgraph(input: RunAgentInput): Promise<Envelope> {
  // ADR-0030: the triage role can run on the opencode carrier. The native
  // subgraph stays the default until every role has cut over.
  if (opencodeCarrierEnabled()) {
    return await withDispatchSurface(input, async (surface) => {
      const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);
      const result = await runOpencodeDispatch({
        role: "triage",
        prompt,
        workspaceRoot: surface.workerCwd,
        dsfHome: surface.dsfHome,
        threadId: input.threadId ?? "triage-default",
        ticketPath: input.ticketPath ?? null,
        trace: process.env.DSF_TRACE_TOOL_LOOP === "1",
      });
      return result.envelope;
    });
  }

  const surface = await resolveDispatchSurface(input);
  const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);

  let model: ResolvedRoleModel;
  try {
    model =
      input.model ??
      (resolveReplayModel() as ResolvedRoleModel | null) ??
      getModel("triage", surface.cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "triage",
      "triage subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildTriageSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      toolDeps: surface.toolDeps,
      policyGate: surface.policyGate,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: surface.workerCwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `triage-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "triage",
        "triage subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runRefineSubgraph(input: RunAgentInput): Promise<Envelope> {
  // ADR-0030: refine can run on the opencode carrier. It brings the research
  // phase with it: refine's `skill_run('dsf-research', …)` is served by the
  // bridge, which runs the research role as a nested carrier dispatch.
  if (opencodeCarrierEnabled()) {
    return await withDispatchSurface(input, async (surface) => {
      const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);
      const result = await runOpencodeDispatch({
        role: "refine",
        prompt,
        workspaceRoot: surface.workerCwd,
        dsfHome: surface.dsfHome,
        threadId: input.threadId ?? "refine-default",
        ticketPath: input.ticketPath ?? null,
        trace: process.env.DSF_TRACE_TOOL_LOOP === "1",
      });
      return result.envelope;
    });
  }

  const surface = await resolveDispatchSurface(input);
  const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);

  let model: ResolvedRoleModel;
  try {
    model =
      input.model ??
      (resolveReplayModel() as ResolvedRoleModel | null) ??
      getModel("refine", surface.cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "refine",
      "refine subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildRefineSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      toolDeps: surface.toolDeps,
      policyGate: surface.policyGate,
      currentIter: input.currentIter,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: surface.workerCwd,
      operation_id: randomUUID(),
      current_iter: input.currentIter ?? null,
    }, { configurable: { thread_id: input.threadId ?? `refine-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "refine",
        "refine subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runReviewSubgraph(input: RunAgentInput): Promise<Envelope> {
  // ADR-0030: review can run on the opencode carrier. The native subgraph stays
  // the default until every role has cut over.
  if (opencodeCarrierEnabled()) {
    return await withDispatchSurface(input, async (surface) => {
      const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);
      const result = await runOpencodeDispatch({
        role: "review",
        prompt,
        workspaceRoot: surface.workerCwd,
        dsfHome: surface.dsfHome,
        threadId: input.threadId ?? "review-default",
        ticketPath: input.ticketPath ?? null,
        trace: process.env.DSF_TRACE_TOOL_LOOP === "1",
      });
      return result.envelope;
    });
  }

  const surface = await resolveDispatchSurface(input);
  const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);

  let model: ResolvedRoleModel;
  try {
    model =
      input.model ??
      (resolveReplayModel() as ResolvedRoleModel | null) ??
      getModel("review", surface.cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "review",
      "review subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildReviewSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      toolDeps: surface.toolDeps,
      policyGate: surface.policyGate,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: surface.workerCwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `review-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "review",
        "review subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runVerifySubgraph(input: RunAgentInput): Promise<Envelope> {
  // ADR-0030: verify can run on the opencode carrier. The native subgraph stays
  // the default until every role has cut over.
  if (opencodeCarrierEnabled()) {
    return await withDispatchSurface(input, async (surface) => {
      const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);
      const result = await runOpencodeDispatch({
        role: "verify",
        prompt,
        workspaceRoot: surface.workerCwd,
        dsfHome: surface.dsfHome,
        threadId: input.threadId ?? "verify-default",
        ticketPath: input.ticketPath ?? null,
        trace: process.env.DSF_TRACE_TOOL_LOOP === "1",
      });
      return result.envelope;
    });
  }

  return await withDispatchSurface(input, async (surface) => {
  const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);

  let model: ResolvedRoleModel;
  try {
    model =
      input.model ??
      (resolveReplayModel() as ResolvedRoleModel | null) ??
      getModel("verify", surface.cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "verify",
      "verify subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildVerifySubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      toolDeps: surface.toolDeps,
      policyGate: surface.policyGate,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: surface.workerCwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `verify-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "verify",
        "verify subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
  });
}

async function runMergeSubgraph(input: RunAgentInput): Promise<Envelope> {
  // Replay fast path: the merge subgraph is deterministic (no LLM), so the
  // replay cassette is consumed directly as the envelope. This mirrors the
  // LLM-driven subgraphs' `resolveReplayModel()` path but skips the model
  // slot entirely (ticket 09).
  const replayJson = resolveReplayEnvelope();
  if (replayJson !== null) {
    try {
      const parsed = JSON.parse(replayJson);
      return parsed as Envelope;
    } catch (err) {
      throw new DispatchError(
        "ENVELOPE_EXTRACTION_FAILED",
        "merge",
        "replay envelope was malformed JSON",
        err,
      );
    }
  }

  const surface = await resolveDispatchSurface(input);
  const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);

  // The merge subgraph is deterministic (spec ID #15; ticket 09) — no model
  // resolution, no LLM. Production callers (the dispatch verb) leave
  // `input.repository` undefined and the primitive resolves a real git-backed
  // `GitRepository` rooted at the ticket's workspace; tests inject a stub via
  // `input.repository`. The 2026-09-25 sweep found the repo seam was never
  // wired on the production path — this resolution closes that gap (T28/T29).
  const repository =
    input.repository ??
    new GitRepository({
      cwd: surface.workerCwd,
      baseBranch: surface.baseBranch,
    });

  // Branch context: per-ticket derivation over the shallow defaults. The
  // source branch is the ticket's implementation branch (`feat/<feature>/<NN>`
  // from `ticketScope`, falling back to the subgraph default `feat/ticket`).
  // The target branch must be resolved HERE (config base branch, else the
  // repo's current branch): the merge subgraph defaults to `main` when no
  // target is passed, which would bypass `GitRepository`'s own current-branch
  // fallback and fail on repos whose default branch is not `main` (the
  // sweep's fixture uses a non-`main` trunk).
  const sourceBranch =
    input.sourceBranch ??
    (input.ticketScope !== undefined
      ? `feat/${input.ticketScope.feature}/${input.ticketScope.nn}`
      : undefined);
  let targetBranch = input.targetBranch;
  if (targetBranch === undefined) {
    const current =
      repository instanceof GitRepository
        ? await repository.currentBranch()
        : undefined;
    targetBranch = surface.baseBranch ?? current ?? undefined;
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildMergeSubgraph({
      repository,
      checkpointer: checkpointer.checkpointer,
      sourceBranch: sourceBranch ?? undefined,
      targetBranch: targetBranch ?? undefined,
      approvedCommitSha: input.approvedCommitSha ?? undefined,
      mergeStrategy: input.mergeStrategy ?? undefined,
      ticketId: input.mergeRecordCtx?.ticket_id,
      reviewArtifactId: input.mergeRecordCtx?.review_artifact_id,
      verificationArtifactId: input.mergeRecordCtx?.verification_artifact_id,
      humanApprovalId: input.mergeRecordCtx?.human_approval_id,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: surface.workerCwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `merge-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "merge",
        "merge subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runCiSubgraph(input: RunAgentInput): Promise<Envelope> {
  // Replay fast path: CI is deterministic (no LLM), so the replay cassette
  // is consumed directly as the envelope (ticket 10).
  const replayJson = resolveReplayEnvelope();
  if (replayJson !== null) {
    try {
      const parsed = JSON.parse(replayJson);
      return parsed as Envelope;
    } catch (err) {
      throw new DispatchError(
        "ENVELOPE_EXTRACTION_FAILED",
        "ci",
        "replay envelope was malformed JSON",
        err,
      );
    }
  }

  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  // The CI gate's commands must describe the implementation the ticket
  // pins, so the gate runs against a checkout of that commit when one is
  // requested (ticket `implementation-ground-truth/04`).
  return await withDispatchSurface(input, async (surface) => {
  const workerCwd = surface.workerCwd;
  const prompt = renderPrompt(input, workerCwd, dsfHome);

  return runWithCheckpointer(input, async (checkpointer) => {
    // Bug 04 fix: derive the CI recipe from the target's package.json
    // (install → typecheck → lint → test → build). When the target has
    // no package.json (or no scripts), fall through to the empty-recipe
    // path (no steps to run, result `passed` with reason "no recipe"),
    // which is the documented no-op for non-Node projects.
    const { readPackageScripts, ciStepsFromPackage } = await import("../ci-runner.ts");
    const scripts = await readPackageScripts(workerCwd);
    const steps = scripts === null ? [] : ciStepsFromPackage(scripts);
    const graph = buildCiSubgraph({
      cwd: workerCwd,
      checkpointer: checkpointer.checkpointer,
      steps,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: workerCwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `ci-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "ci",
        "ci subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
  });
}

async function runImplementSubgraph(input: RunAgentInput): Promise<Envelope> {
  // ADR-0030: implement can run on the opencode carrier. It is the last role
  // with a model loop, and the one that writes the tree and commits.
  if (opencodeCarrierEnabled()) {
    return await withDispatchSurface(input, async (surface) => {
      const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);
      const result = await runOpencodeDispatch({
        role: "implement",
        prompt,
        workspaceRoot: surface.workerCwd,
        dsfHome: surface.dsfHome,
        threadId: input.threadId ?? "implement-default",
        ticketPath: input.ticketPath ?? null,
        trace: process.env.DSF_TRACE_TOOL_LOOP === "1",
      });
      return result.envelope;
    });
  }

  const surface = await resolveDispatchSurface(input);
  const prompt = renderPrompt(input, surface.workerCwd, surface.dsfHome);

  let model: ResolvedRoleModel;
  try {
    model =
      input.model ??
      (resolveReplayModel() as ResolvedRoleModel | null) ??
      getModel("implement", surface.cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "implement",
      "implement subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildImplementSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      toolDeps: surface.toolDeps,
      policyGate: surface.policyGate,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: surface.workerCwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `implement-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "implement",
        "implement subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

// Research subgraph branch (ADR-0017). Invoked from dsf-refine via
// skill_run — refine's tool loop calls `skill_run { name: "dsf-research",
// input: { ... } }`, which routes through adaptSkillToSubgraph to
// runAgent({ role: "research", prompt }). The subgraph reads the ticket,
// runs context7 + repo scan + (opt-in) web search, and emits a typed
// ResearchArtifact envelope that refine embeds into spec.md.
//
// Reuses the refine model's slot (research is invoked from refine's tool
// loop; a separate model slot would mean a separate provider config and is
// not warranted at MVP).
async function runResearchSubgraph(input: RunAgentInput): Promise<Envelope> {
  const surface = await resolveDispatchSurface(input);
  // `renderPrompt` treats a supplied prompt as a REPLACEMENT for the role
  // prompt file, and the skill bridge (`adaptSkillToSubgraph`) always supplies
  // one. Research is reachable only through that bridge, so the naive render
  // ran the model on the invocation JSON alone — no procedure, no hard rules,
  // no output contract, no corrective section. Two probe runs on 2026-10-22
  // proved it: both reported "envelope parse failed with no corrective round"
  // while the corrective section sat unused in dsf-research.md.
  const rolePrompt = renderPrompt(
    { ...input, prompt: undefined, promptArgs: undefined },
    surface.workerCwd,
    surface.dsfHome,
  );
  const invocation = (input.prompt ?? input.promptArgs ?? "").trim();
  const prompt = withInvocationUserTurn(rolePrompt, invocation);

  let model: ResolvedRoleModel;
  try {
    model =
      input.model ??
      (resolveReplayModel() as ResolvedRoleModel | null) ??
      getModel("refine", surface.cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "research",
      "research subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildResearchSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      toolDeps: surface.toolDeps,
      policyGate: surface.policyGate,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd: surface.workerCwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `research-default` } });

    // The research subgraph does not produce a DispatchEnvelope — it produces
    // a ResearchArtifact envelope. Refine consumes the artifact via its own
    // tool loop. For the dispatch primitive, we return a synthetic envelope
    // carrying the artifact as a note so the runner stays uniform.
    const researchArtifact = result.research_artifact;
    if (researchArtifact === null || researchArtifact === undefined) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "research",
        "research subgraph completed without producing a ResearchArtifact",
      );
    }
    return researchArtifactEnvelope(researchArtifact);
  });
}
