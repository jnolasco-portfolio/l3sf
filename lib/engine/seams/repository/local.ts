// GitRepository (ticket 01 spec Implementation Decision 8; wired for
// production in the 2026-09-25 sweep). The production `Repository`
// implementation: roots branch/merge operations at a real git working tree
// and runs them through the engine's `spawn.run` helper — the same runner the
// `Workspace` seam uses, so there is one subprocess primitive and no
// unrestricted shell.
//
// The deterministic `merge` subgraph (ticket 09) runs through
// `Repository.merge()` — no LLM, no tool surface. `GitRepository.merge`
// executes a real `git merge --no-ff`, resolves the merge commit SHA, and
// returns a typed `MergeResult`. Failures (missing branch, conflict, checkout
// refusal) are surfaced as `{ merged: false, conflict: true, reason }` and the
// repo is restored to the pre-call branch with `git merge --abort` so a failed
// merge never leaves the working tree mid-conflict.
import { resolve } from "node:path";

import { run as spawnRun, type SpawnOptions } from "../../spawn.ts";
import type { RunResult } from "../workspace.ts";
import type {
  CreateBranchResult,
  MergeResult,
  Repository,
} from "../repository.ts";

export interface GitRepositoryOptions {
  /** Root of the git working tree (the workspace path). */
  readonly cwd: string;
  /** Subprocess runner override (test seam). Defaults to `spawn.run`. */
  readonly runner?: (options: SpawnOptions) => Promise<RunResult>;
  /** Configured base branch (from `l3sf.config.json` `workspace.baseBranch`). */
  readonly baseBranch?: string;
}

export class GitRepository implements Repository {
  readonly path: string;
  private readonly runner: (options: SpawnOptions) => Promise<RunResult>;
  private readonly baseBranch?: string;

  constructor(options: GitRepositoryOptions) {
    this.path = resolve(options.cwd);
    this.runner = options.runner ?? spawnRun;
    this.baseBranch = options.baseBranch;
  }

  private async git(args: readonly string[]): Promise<RunResult> {
    return await this.runner({ command: "git", args: [...args], cwd: this.path });
  }

  /** The checked-out branch, or `null` on a detached HEAD / unborn HEAD. */
  async currentBranch(): Promise<string | null> {
    const result = await this.git(["rev-parse", "--abbrev-ref", "HEAD"]);
    if (result.exitCode !== 0) return null;
    const name = result.stdout.trim();
    return name === "HEAD" || name.length === 0 ? null : name;
  }

  async createBranch(name: string, baseBranch?: string): Promise<CreateBranchResult> {
    const base = baseBranch ?? this.baseBranch ?? (await this.currentBranch()) ?? "main";
    const rev = await this.git(["rev-parse", "--verify", base]);
    if (rev.exitCode !== 0 || rev.stdout.trim().length === 0) {
      throw new Error(
        `createBranch failed: base branch '${base}' does not exist in '${this.path}'`,
      );
    }
    const baseSha = rev.stdout.trim();

    const checkout = await this.git(["checkout", base]);
    if (checkout.exitCode !== 0) {
      throw new Error(
        `createBranch failed: cannot checkout base branch '${base}': ` +
          `${checkout.stderr.trim() || checkout.stdout.trim()}`,
      );
    }
    const create = await this.git(["checkout", "-b", name]);
    if (create.exitCode !== 0) {
      throw new Error(
        `createBranch failed: cannot create branch '${name}': ` +
          `${create.stderr.trim() || create.stdout.trim()}`,
      );
    }
    return { name, baseSha };
  }

  // Returns true iff `branch` exists as a local ref. Used by the merge
  // subgraph (Bug 06 fix) to detect the "approved commit already lives on
  // the target" case: on the local tracker path the implement role
  // commits to the integration branch directly, so the per-ticket source
  // branch (`feat/<feature>/<NN>`) never exists and `git merge` errors
  // with "not something we can merge". When the approved commit is
  // already an ancestor of the target, the merge is a no-op success.
  async branchExists(branch: string): Promise<boolean> {
    const r = await this.git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    return r.exitCode === 0;
  }

  // Returns true iff `sha` is an ancestor of (or equal to) `ref`.
  // Exits non-zero on invalid input (unknown sha / ref), which the caller
  // surfaces as `false` via the helper. Used by the merge subgraph to
  // recognise an already-merged approved commit.
  async isAncestor(sha: string, ref: string): Promise<boolean> {
    const r = await this.git(["merge-base", "--is-ancestor", sha, ref]);
    return r.exitCode === 0;
  }

  /** The full commit SHA at HEAD, or `null` when unborn or unreadable.
   * Used by the dispatch verb's T11 commit-newness guard (rerun ticket 06). */
  async headSha(): Promise<string | null> {
    const rev = await this.git(["rev-parse", "--verify", "--quiet", "HEAD"]);
    return rev.exitCode === 0 ? rev.stdout.trim() || null : null;
  }

  /** `true` iff `sha` resolves to an existing commit object. Blobs, tags
   * without peeling, and misspellings fail here (rerun ticket 06). */
  async commitExists(sha: string): Promise<boolean> {
    const rev = await this.git(["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
    return rev.exitCode === 0;
  }

  /** Returns the list of files in a commit. Used by the dispatch verb's
   * binding-refresh check to determine if the spawn-time HEAD already
   * carries the implementation. */
  async commitFiles(sha: string): Promise<string[]> {
    const result = await this.git(["diff-tree", "--no-commit-id", "--name-only", "-r", sha]);
    if (result.exitCode !== 0) return [];
    return result.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
  }

  // Merges `branch` into `into` (default: the configured base branch, else the
  // repo's current branch). A failed merge returns `{ merged: false,
  // conflict: true, reason }` and restores the pre-call branch — the merge
  // subgraph maps `conflict: true` to T29 (human decision) so a branch that
  // cannot be merged never advances a ticket silently.
  async merge(branch: string, into?: string): Promise<MergeResult> {
    const target =
      into ??
      this.baseBranch ??
      (await this.currentBranch()) ??
      "main";
    if (branch === target) {
      return {
        merged: false,
        conflict: true,
        reason: `refusing to merge '${branch}' into itself (already on target branch)`,
      };
    }
    const original = await this.currentBranch();

    const checkout = await this.git(["checkout", target]);
    if (checkout.exitCode !== 0) {
      return {
        merged: false,
        conflict: true,
        reason:
          `cannot checkout target branch '${target}': ` +
          `${checkout.stderr.trim() || checkout.stdout.trim()}`,
      };
    }

    // `--no-ff` guarantees a merge commit even when git could fast-forward, so
    // the merge record always pins a real merge SHA. `--no-edit` keeps the
    // deterministic subgraph non-interactive (no editor prompt on conflicts).
    const merge = await this.git(["merge", "--no-ff", "--no-edit", branch]);
    if (merge.exitCode === 0) {
      const head = await this.git(["rev-parse", "HEAD"]);
      return { merged: true, sha: head.stdout.trim() };
    }

    // Restore a consistent working state: abort the failed merge and return to
    // the branch the caller was on.
    await this.git(["merge", "--abort"]);
    if (original !== null && original !== target) {
      await this.git(["checkout", original]);
    }
    return {
      merged: false,
      conflict: true,
      reason: merge.stderr.trim() || merge.stdout.trim() || "git merge failed",
    };
  }
}