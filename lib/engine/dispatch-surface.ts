// Dispatch surface factory (ADR-0011, ticket 12).
//
// The dispatch primitive's one composition step — resolving the working
// surface (workspace, artifact store, todo store, external clients, policy
// gate) that every Sub-agent role executes against — is centralized here
// rather than inline in `lib/engine/dispatch.ts`. This gives two separate
// test surfaces: workspace selection (pinned checkout vs. worktree vs.
// local) can be exercised without constructing `ToolDeps`, and tool dep
// assembly can be tested with a stubbed workspace.
//
// The caller (`withDispatchSurface` in `dispatch.ts`) is a thin coordinator
// that requests a workspace, builds tool deps, and wraps the body in a
// cleanup scope. The factory itself is pure about composition: it does not
// know about envelopes, prompts, or the carrier.

import { join } from "node:path";

import { LocalArtifactStore } from "./seams/artifact-store/local.ts";
import { createContext7Client } from "./seams/context7.ts";
import { createBraveSearchClient } from "./seams/web-search.ts";
import { defaultPolicyGate, type PolicyGate } from "./seams/policy-gate.ts";
import { TodoStore } from "./seams/todo-store.ts";
import { type ArtifactStore } from "./seams/artifact-store.ts";
import { type Workspace } from "./seams/workspace.ts";
import { buildDispatchWorkspace } from "./seams/workspace/factory.ts";
import { loadSkill } from "./seams/skill-registry.ts";
import { resolveL3sfHome } from "./l3sf-home.ts";
import { readL3sfConfig } from "./l3sf-config.ts";
import { PinnedCheckoutWorkspace } from "./seams/workspace/pinned.ts";

/**
 * The result of workspace resolution. The cleanup function is present only
 * when a pinned checkout was created and must be called after the dispatch
 * body completes.
 */
export interface WorkspaceResult {
  readonly workspace: Workspace;
  readonly cleanup: (() => Promise<void>) | null;
}

/**
 * Resolves the workspace for a dispatch. Picks between a pinned checkout
 * (when `pinnedCommitSha` is set) and a regular workspace (local or
 * worktree, driven by `l3sf.config.json` `workspace.kind` and `ticketScope`).
 */
export async function resolveWorkspace(
  input: { cwd?: string; l3sfHomeOverride?: string; pinnedCommitSha?: string | null; ticketScope?: { readonly feature: string; readonly nn: string } },
): Promise<WorkspaceResult> {
  const cwd = input.cwd ?? process.cwd();
  const l3sfHome = input.l3sfHomeOverride ?? resolveL3sfHome().resolved;
  const config = readL3sfConfig(cwd);
  const policyGate = defaultPolicyGate(config?.policy);

  const pinnedSha = input.pinnedCommitSha ?? null;
  let workspace: Workspace;
  let cleanup: (() => Promise<void>) | null = null;

  if (pinnedSha !== null && pinnedSha.trim().length > 0) {
    const pinned = await PinnedCheckoutWorkspace.create({
      repoDir: cwd,
      sha: pinnedSha,
      l3sfHome,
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
        l3sfHome,
        workspaceConfig: config?.workspace,
        policyGate,
        ticketScope: input.ticketScope,
      });
    }
  } else {
    workspace = await buildDispatchWorkspace({
      cwd,
      l3sfHome,
      workspaceConfig: config?.workspace,
      policyGate,
      ticketScope: input.ticketScope,
    });
  }

  return { workspace, cleanup };
}

/**
 * Assembles the tool dependencies a dispatch needs. Creates the per-call
 * artifact store, todo store, and external lookup clients (context7, brave
 * search) that each tool execute closes over.
 */
export function buildToolDeps(
  workspace: Workspace,
  input: {
    role: string;
    cwd?: string;
    l3sfHomeOverride?: string;
    ticketPath?: string | null;
    generateEventId?: () => string;
  },
): { toolDeps: import("./seams/tools.ts").ToolDeps; policyGate: PolicyGate } {
  const cwd = input.cwd ?? process.cwd();
  const l3sfHome = input.l3sfHomeOverride ?? resolveL3sfHome().resolved;
  const config = readL3sfConfig(cwd);
  const policyGate = defaultPolicyGate(config?.policy);

  const artifactStore = new LocalArtifactStore({ root: join(l3sfHome, ".artifacts") });
  const todoStore = new TodoStore();
  const context7Client = createContext7Client();
  const webSearchClient = createBraveSearchClient();

  return {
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
    policyGate,
  };
}

/**
 * Assembles a full `DispatchSurface` from a resolved workspace and tool
 * deps. The caller (`withDispatchSurface`) wires these together and wraps
 * the body in the cleanup scope.
 */
export function assembleSurface(
  workspaceResult: WorkspaceResult,
  deps: { toolDeps: import("./seams/tools.ts").ToolDeps; policyGate: PolicyGate },
  input: { cwd?: string; l3sfHomeOverride?: string },
): import("./dispatch.ts").DispatchSurface {
  const cwd = input.cwd ?? process.cwd();
  const l3sfHome = input.l3sfHomeOverride ?? resolveL3sfHome().resolved;
  const config = readL3sfConfig(cwd);

  return {
    cwd,
    l3sfHome,
    workerCwd: workspaceResult.workspace.path,
    workspace: workspaceResult.workspace,
    baseBranch: config?.workspace?.baseBranch,
    artifactStore: deps.toolDeps.artifactStore,
    policyGate: deps.policyGate,
    cleanup: workspaceResult.cleanup,
    toolDeps: deps.toolDeps,
  };
}
