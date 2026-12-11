// Dispatch workspace factory (ticket 12). The dispatch primitive reads
// `l3sf.config.json` `workspace.kind` and instantiates the matching `Workspace`
// implementation for a call:
//   - `local` (default)  -> `LocalWorkspace` rooted at the dispatch `cwd`;
//   - `worktree`         -> `WorktreeWorkspace` rooted at
//                           `<L3SF_HOME>/.worktrees/<feature>/<NN>/`, when the
//                           call identifies its per-ticket scope; falls back to
//                           `LocalWorkspace` when no scope is available (the
//                           dispatch cannot isolate a run without a ticket).
//
// The policy gate built from `l3sf.config.json` `policy` is threaded into every
// constructed workspace so none of these paths runs an un-gated shell.
import type { SpawnOptions } from "../../spawn.ts";
import type { PolicyGate } from "../policy-gate.ts";
import type { RunResult, Workspace, WorkspaceConfig } from "../workspace.ts";
import { LocalWorkspace } from "./local.ts";
import { WorktreeWorkspace } from "./worktree.ts";

export interface DispatchWorkspaceOptions {
  /** Root for `local` workspaces; the main repo for `worktree` ones. */
  readonly cwd?: string;
  /** `L3SF_HOME`, the root for `.worktrees/`. */
  readonly l3sfHome: string;
  /** Parsed `workspace` section of `l3sf.config.json`. */
  readonly workspaceConfig?: WorkspaceConfig;
  /** The gate every workspace op consults (built from the `policy` section). */
  readonly policyGate: PolicyGate;
  /** Per-ticket scope that enables `worktree` isolation when configured. */
  readonly ticketScope?: { readonly feature: string; readonly nn: string };
  /** Subprocess runner override (test seam). Defaults to `spawn.run`. */
  readonly runner?: (options: SpawnOptions) => Promise<RunResult>;
}

export async function buildDispatchWorkspace(
  opts: DispatchWorkspaceOptions,
): Promise<Workspace> {
  const { cwd, l3sfHome, workspaceConfig, policyGate, ticketScope, runner } = opts;

  if (workspaceConfig?.kind === "worktree" && ticketScope !== undefined) {
    return await WorktreeWorkspace.create({
      repoDir: cwd,
      l3sfHome,
      feature: ticketScope.feature,
      nn: ticketScope.nn,
      baseBranch: workspaceConfig.baseBranch,
      policyGate,
      config: workspaceConfig,
      runner,
    });
  }

  return new LocalWorkspace({
    cwd,
    runner,
    policyGate,
    config: workspaceConfig,
  });
}