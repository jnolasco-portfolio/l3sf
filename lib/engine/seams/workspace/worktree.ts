// WorktreeWorkspace (ticket 12). A `Workspace` implementation that operates
// inside a per-ticket git worktree rooted at
// `<L3SF_HOME>/.worktrees/<feature>/<NN>/`, split from the configured base
// branch, so `applyPatch` / `createCommit` cannot write outside the ticket's
// working tree. Construction (`WorktreeWorkspace.create`) creates the worktree
// from the main repo; a pre-existing worktree directory is reused so a crashed
// run resumes in place (`git worktree add` refuses an existing directory).
//
// All `Workspace` ops delegate to a `LocalWorkspace` rooted at the worktree
// path, so the escape guard and the policy gate apply unchanged — and a
// `commit` advances the worktree's branch head, whose SHA is the "recorded as
// the worktree's branch head" shape the Engine validates via
// `lib/implement-analysis.ts:isGitSha`.
//
// Pure seam — no runtime dependency on LangGraph or Vercel AI SDK.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { run as spawnRun, type SpawnOptions } from "../../spawn.ts";
import { resolveL3sfHome } from "../../l3sf-home.ts";
import { LocalWorkspace } from "./local.ts";
import type { PolicyGate } from "../policy-gate.ts";
import type {
  CommitResult,
  FileEntry,
  GitDiffScope,
  Patch,
  RunResult,
  Workspace,
  WorkspaceConfig,
  WorkingTreeEntry,
} from "../workspace.ts";

export interface WorktreeWorkspaceOptions {
  /** Main repo the worktree is created from. Defaults to `process.cwd()`. */
  readonly repoDir?: string;
  /** Root for `.worktrees/`. Defaults to `resolveL3sfHome().resolved`. */
  readonly l3sfHome?: string;
  /** Feature slug, e.g. "vercel-langgraph". */
  readonly feature: string;
  /** Ticket number, e.g. "12" (the `<NN>` in `<feature>-<NN>`). */
  readonly nn: string;
  /** Base branch the worktree splits from. Defaults to the repo's current branch. */
  readonly baseBranch?: string;
  /** Policy gate consulted by the worktree's ops. Defaults to allow-all. */
  readonly policyGate?: PolicyGate;
  readonly config?: WorkspaceConfig;
  /** Subprocess runner override (test seam). Defaults to `spawn.run`. */
  readonly runner?: (options: SpawnOptions) => Promise<RunResult>;
}

// Sanitizes a feature slug for use inside a branch name (git branch names may
// contain `/` but must avoid spaces and control characters).
function worktreeBranchName(feature: string, nn: string): string {
  const safe = feature.replace(/[^a-zA-Z0-9._-]+/g, "-");
  return `l3sf/${safe}-${nn}`;
}

export class WorktreeWorkspace implements Workspace {
  /** Absolute path of the worktree checkout. */
  readonly path: string;
  /** The worktree's branch name (`l3sf/<feature>-<nn>`). */
  readonly branch: string;

  private readonly inner: LocalWorkspace;
  private readonly repoDir: string;
  private readonly runner: (options: SpawnOptions) => Promise<RunResult>;

  private constructor(
    inner: LocalWorkspace,
    repoDir: string,
    branch: string,
    path: string,
    runner: (options: SpawnOptions) => Promise<RunResult>,
  ) {
    this.inner = inner;
    this.repoDir = repoDir;
    this.branch = branch;
    this.path = path;
    this.runner = runner;
  }

  /** Creates the per-ticket worktree (or reuses an existing one) and returns
   *  a workspace rooted inside it. */
  static async create(options: WorktreeWorkspaceOptions): Promise<WorktreeWorkspace> {
    const repoDir = resolve(options.repoDir ?? process.cwd());
    const l3sfHome = resolveL3sfHome(options.l3sfHome).resolved;
    const branch = worktreeBranchName(options.feature, options.nn);
    const path = join(l3sfHome, ".worktrees", options.feature, options.nn);
    mkdirSync(dirname(path), { recursive: true });
    const runner = options.runner ?? spawnRun;

    if (!existsSync(path)) {
      const args = ["worktree", "add", "-b", branch, path];
      if (options.baseBranch !== undefined && options.baseBranch.length > 0) {
        args.push(options.baseBranch);
      }
      const result = await runner({ command: "git", args, cwd: repoDir });
      if (result.exitCode !== 0) {
        throw new Error(
          `WorktreeWorkspace: git worktree add failed (exit ${result.exitCode}): ` +
            result.stderr.slice(0, 500),
        );
      }
    }

    const inner = new LocalWorkspace({
      cwd: path,
      runner,
      policyGate: options.policyGate,
      config: options.config,
    });
    return new WorktreeWorkspace(inner, repoDir, branch, path, runner);
  }

  /**
   * Removes the worktree (test + cleanup seam). Not part of the `Workspace`
   * contract; runs from the main repo because git refuses to remove the
   * worktree it is currently operating inside.
   */
  async remove(): Promise<void> {
    const result = await this.runner({
      command: "git",
      args: ["worktree", "remove", "--force", this.path],
      cwd: this.repoDir,
    });
    if (result.exitCode !== 0) {
      throw new Error(
        `WorktreeWorkspace.remove: git worktree remove failed (exit ${result.exitCode}): ` +
          result.stderr.slice(0, 500),
      );
    }
  }

  // Workspace ops delegate to the worktree-rooted LocalWorkspace.
  readFile(relPath: string): Promise<string> {
    return this.inner.readFile(relPath);
  }

  writeFile(relPath: string, content: string): Promise<void> {
    return this.inner.writeFile(relPath, content);
  }

  editFile(
    relPath: string,
    oldText: string,
    newText: string,
  ): Promise<boolean> {
    return this.inner.editFile(relPath, oldText, newText);
  }

  listFiles(relPath?: string): Promise<readonly FileEntry[]> {
    return this.inner.listFiles(relPath);
  }

  searchContent(pattern: string, relPath?: string): Promise<readonly string[]> {
    return this.inner.searchContent(pattern, relPath);
  }

  applyPatch(patch: Patch): Promise<void> {
    return this.inner.applyPatch(patch);
  }

  run(
    command: string,
    args?: readonly string[],
    env?: Readonly<Record<string, string>>,
  ): Promise<RunResult> {
    return this.inner.run(command, args, env);
  }

  changedPaths(
    base: string,
    head: string,
  ): Promise<readonly string[] | null> {
    return this.inner.changedPaths(base, head);
  }

  gitDiff(scope?: string | GitDiffScope): Promise<string> {
    return this.inner.gitDiff(scope);
  }

  commit(message: string, paths?: readonly string[], amend?: boolean): Promise<CommitResult> {
    return this.inner.commit(message, paths, amend);
  }

  // Rerun ticket 13 (O2): the worker commits in the worktree, so the T11
  // guards' reference HEAD is the worktree branch's tip, delegated to the
  // worktree-rooted LocalWorkspace.
  workingHeadSha(): Promise<string | null> {
    return this.inner.workingHeadSha();
  }

  // The T11 commit-completeness guard reads the worker tree's uncommitted
  // paths — the worktree's own, not the dispatch cwd's.
  workingTreeStatus(
    base?: string,
  ): Promise<readonly WorkingTreeEntry[] | null> {
    return this.inner.workingTreeStatus(base);
  }
}