// PinnedCheckoutWorkspace (ticket `implementation-ground-truth/04`).
//
// A `Workspace` rooted at a checkout of one specific commit. The verify
// dispatch and the CI gate execute inside it, so the tree the
// verification exercised is the tree the commit describes.
//
// The exact-commit pin was, until this workspace existed, a string
// comparison on a self-report: the verify role had no git tool, so it
// could not check out the commit it claimed to verify, and the CI runner
// executed with `cwd` set to the working tree. A working tree carries
// files the commit does not, so the verification's headline evidence could
// describe a tree the commit could not reproduce.
//
// Two things are overlaid onto the checkout, and only two:
//
//   - the L3SF state directory (`.scratch/`), so the role reads the live
//     ticket with its audit trail and the live spec. The state is L3SF's
//     own; the implementation is the commit's.
//   - the dependency directory, when the repository does not track it. A
//     checkout of a commit in a repository that gitignores its
//     dependencies has no dependencies, and the verification's commands
//     would fail before they ran.
//
// Everything else in the checkout is the commit's tree, exactly.
import { cpSync, existsSync, symlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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

/** The state directory L3SF owns. Overlaid onto the checkout. */
export const L3SF_STATE_DIRECTORY = ".scratch";

/** The dependency directory, when the repository does not track it. */
export const DEPENDENCY_DIRECTORY = "node_modules";

export interface PinnedCheckoutOptions {
  /** The repository the commit lives in. */
  readonly repoDir: string;
  /** The pinned commit. */
  readonly sha: string;
  /** Root for `.worktrees/`. Defaults to `resolveL3sfHome().resolved`. */
  readonly l3sfHome?: string;
  /** Policy gate consulted by the workspace's ops. Defaults to allow-all. */
  readonly policyGate?: PolicyGate;
  readonly config?: WorkspaceConfig;
  /** Subprocess runner override (test seam). Defaults to `spawn.run`. */
  readonly runner?: (options: SpawnOptions) => Promise<RunResult>;
  /** Overlays the L3SF state directory from the repository. Default true. */
  readonly overlayState?: boolean;
  /** Links the dependency directory when the checkout has none. Default true. */
  readonly linkDependencies?: boolean;
}

/** Thrown when a pinned checkout cannot be created. */
export class PinnedCheckoutError extends Error {
  override readonly name = "PinnedCheckoutError";
  constructor(message: string) {
    super(message);
  }
}

export class PinnedCheckoutWorkspace implements Workspace {
  /** Absolute path of the checkout. */
  readonly path: string;
  /** The commit the checkout is at. */
  readonly sha: string;

  private readonly inner: LocalWorkspace;
  private readonly repoDir: string;
  private readonly runner: (options: SpawnOptions) => Promise<RunResult>;

  private constructor(
    inner: LocalWorkspace,
    repoDir: string,
    sha: string,
    path: string,
    runner: (options: SpawnOptions) => Promise<RunResult>,
  ) {
    this.inner = inner;
    this.repoDir = repoDir;
    this.sha = sha;
    this.path = path;
    this.runner = runner;
  }

  /**
   * Creates the checkout of the pinned commit (or reuses an existing one) and
   * returns a workspace rooted inside it.
   *
   * Returns null when the target is not a git repository: a pinned commit
   * only means something in a repository, so the pin does not apply and the
   * dispatch proceeds against the working tree. A checkout that FAILS in a
   * repository that IS one is an error, and throws — a verification that
   * claims a pin it did not enforce is worse than no verification.
   */
  static async create(
    options: PinnedCheckoutOptions,
  ): Promise<PinnedCheckoutWorkspace | null> {
    const repoDir = resolve(options.repoDir);
    const l3sfHome = resolveL3sfHome(options.l3sfHome).resolved;
    const sha = options.sha.trim();
    if (sha.length === 0) {
      throw new PinnedCheckoutError("the pinned commit is empty");
    }
    // The checkout's path must have no component that starts with a dot.
    //
    // The `send` module that Express's `res.sendFile` delegates to refuses a
    // path with a dot-directory component when no `root` option is given —
    // the default `dotfiles` behaviour ignores such a path, and ignoring it
    // means a 404. `express.static` is unaffected, because it resolves
    // relative to its root and the dot component sits above that root. A
    // target that serves its own files with `res.sendFile` therefore fails
    // every such route when it is run from a checkout under `.worktrees`.
    //
    // The target's code is not the engine's to second-guess, so the
    // checkout goes to the operating system's temporary directory: outside
    // the target's tree, so it does not appear in the target's `git status`,
    // and without a dot component.
    const path = pinnedCheckoutPath(sha);
    const runner = options.runner ?? spawnRun;

    if (!(await isGitRepository(repoDir, runner))) return null;

    if (!existsSync(path)) {
      const result = await runner({
        command: "git",
        args: ["worktree", "add", "--detach", path, sha],
        cwd: repoDir,
      });
      if (result.exitCode !== 0) {
        throw new PinnedCheckoutError(
          `git worktree add --detach ${sha} failed (exit ${result.exitCode}): ` +
            `${result.stderr.slice(0, 500)}`,
        );
      }
    }

    if (options.overlayState !== false) {
      overlayStateDirectory(repoDir, path);
    }
    if (options.linkDependencies !== false) {
      linkDependencies(repoDir, path);
    }

    const inner = new LocalWorkspace({
      cwd: path,
      runner,
      policyGate: options.policyGate,
      config: options.config,
    });
    return new PinnedCheckoutWorkspace(inner, repoDir, sha, path, runner);
  }

  /**
   * Removes the checkout (cleanup seam). Not part of the `Workspace`
   * contract; runs from the main repository because git refuses to remove
   * the worktree it is currently operating inside.
   */
  async remove(): Promise<void> {
    const result = await this.runner({
      command: "git",
      args: ["worktree", "remove", "--force", this.path],
      cwd: this.repoDir,
    });
    if (result.exitCode !== 0) {
      throw new PinnedCheckoutError(
        `git worktree remove failed (exit ${result.exitCode}): ` +
          `${result.stderr.slice(0, 500)}`,
      );
    }
  }

  // Workspace ops delegate to the checkout-rooted LocalWorkspace.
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

  workingHeadSha(): Promise<string | null> {
    return this.inner.workingHeadSha();
  }

  workingTreeStatus(
    base?: string,
  ): Promise<readonly WorkingTreeEntry[] | null> {
    return this.inner.workingTreeStatus(base);
  }
}

/**
 * The path a pinned checkout is created at.
 *
 * Exported so the property is testable: no component of the path may start
 * with a dot.
 */
export function pinnedCheckoutPath(sha: string, root: string = tmpdir()): string {
  const safe = sha.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 12);
  return join(root, `l3sf-pinned-${safe}-${randomUUID().slice(0, 8)}`);
}

/**
 * Whether the directory is inside a git repository. A target that is not
 * one has no pinned commit, so the pin does not apply to it.
 */
export async function isGitRepository(
  repoDir: string,
  runner: (options: SpawnOptions) => Promise<RunResult> = spawnRun,
): Promise<boolean> {
  const result = await runner({
    command: "git",
    args: ["rev-parse", "--git-dir"],
    cwd: repoDir,
  });
  return result.exitCode === 0;
}

/**
 * Overlays the L3SF state directory from the repository onto the checkout.
 * The state is L3SF's own — the live ticket, its audit trail, the live spec
 * — and the verify role must read the current one, not the copy the commit
 * happened to carry.
 */
export function overlayStateDirectory(repoDir: string, checkoutPath: string): void {
  const source = join(repoDir, L3SF_STATE_DIRECTORY);
  if (!existsSync(source)) return;
  cpSync(source, join(checkoutPath, L3SF_STATE_DIRECTORY), { recursive: true });
}

/**
 * Links the dependency directory from the repository into the checkout when
 * the checkout has none. A repository that tracks its dependencies needs
 * nothing: the checkout already carries them.
 */
export function linkDependencies(repoDir: string, checkoutPath: string): void {
  const source = join(repoDir, DEPENDENCY_DIRECTORY);
  const target = join(checkoutPath, DEPENDENCY_DIRECTORY);
  if (!existsSync(source)) return;
  if (existsSync(target)) return;
  symlinkSync(source, target, "dir");
}
