// Workspace seam (spec ID #16, #20; ticket 01). `Workspace` is the typed
// abstraction over the dispatch's `cwd` + `spawn.run` path that the tool
// surface (`lib/engine/seams/tools/`, spec Implementation Decision 6) backs
// against. Every file/git/shell operation an agent can perform flows through
// one of these methods — there is no unrestricted-shell escape hatch.
//
// Implementations: `LocalWorkspace` (today's behaviour — direct `cwd`,
// `lib/engine/seams/workspace/local.ts`, ticket 01) and `WorktreeWorkspace`
// (per-ticket git worktree isolation, `lib/engine/seams/workspace/worktree.ts`,
// ticket 12). The Engine picks the implementation from `l3sf.config.json`
// `workspace.kind`; default is `LocalWorkspace`.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI SDK.
import { z } from "zod";

import type { WorkingTreeEntry } from "../t11-commit-completeness.ts";

export type { WorkingTreeEntry };

// The Zod schema for a workspace's *config* (validated from
// `l3sf.config.json` `workspace` section per call). `kind` names the
// implementation; the remaining fields tune it.
export const WorkspaceConfigSchema = z
  .object({
    kind: z.enum(["local", "worktree"]).default("local"),
    // Root the workspace's path resolution at a fixed directory instead of
    // the dispatch `cwd` (test seam + per-feature config).
    path: z.string().min(1).optional(),
    // Base branch a `worktree`-kind workspace splits from (the ticket's
    // "configured base branch"). Defaults to the repo's current branch when
    // omitted.
    baseBranch: z.string().min(1).optional(),
    // Max bytes `readFile`/`searchContent` return; oversized reads are
    // truncated (policy gate, spec ID #17).
    maxReadBytes: z.number().int().min(0).max(10_000_000).optional(),
    // Max wall-clock ms for `run` (policy gate, spec ID #17).
    maxRunDurationMs: z.number().int().min(0).optional(),
  })
  .strict();

export type WorkspaceConfig = z.infer<typeof WorkspaceConfigSchema>;

// A unified-diff patch (the `apply_patch` tool's payload). Applied with
// `git apply` semantics by the concrete implementations.
export interface Patch {
  readonly from: string;
  readonly to: string;
  readonly diff: string;
}

// Optional ref scope for `gitDiff`: diff the working tree (no refs), one ref
// (that ref vs the working tree), or two refs (base vs head), optionally
// restricted to a pathspec.
export interface GitDiffScope {
  readonly base?: string;
  readonly head?: string;
  readonly pathspec?: string;
}

// Result of a `commit` call: the commit SHA and the files it touched.
export interface CommitResult {
  readonly sha: string;
  readonly files: readonly string[];
}

// Result of a `run` call. Mirrors the spawn helper's shape so verb and tool
// layers can classify failures without importing the engine's spawn internals.
export interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly durationMs: number;
  readonly killedByTimeout: boolean;
}

// A file entry returned by `listFiles`/`searchContent`.
export interface FileEntry {
  readonly path: string;
  readonly sizeBytes: number;
}

export interface Workspace {
  // Absolute root of the workspace (the worktree / cwd), tools resolve
  // relative paths against it and cannot escape it without a per-ticket
  // policy override (spec ID #20).
  readonly path: string;

  readFile(relPath: string): Promise<string>;
  // Writes `content` to `relPath` inside the workspace. Creates the file if
  // it does not exist; overwrites if it does. Policy-gated by path. Use this
  // for new files; use `applyPatch` for exact-match hunks against an existing
  // file. The `git apply` semantics inside `applyPatch` cannot create new
  // files in the apply step (the agent would need to first touch them
  // outside the patch), so this tool closes that gap.
  writeFile(relPath: string, content: string): Promise<void>;
  listFiles(relPath?: string): Promise<readonly FileEntry[]>;
  searchContent(pattern: string, relPath?: string): Promise<readonly string[]>;
  // Applies a unified diff (git apply semantics). Policy-gated by path.
  applyPatch(patch: Patch): Promise<void>;
  /**
   * Replaces an exact string in an existing file.
   *
   * `applyPatch` is git-apply: the hunk's context must match the file
   * exactly, so a model writing a hunk from memory fails on the context
   * rather than on the change it meant. This is the middle operation
   * between an exact-context patch and a whole-file rewrite: it changes
   * one string and leaves everything around it alone.
   *
   * Returns false when the string is not in the file, or when it appears
   * more than once — the tool must not guess which occurrence was meant.
   */
  editFile(
    relPath: string,
    oldText: string,
    newText: string,
  ): Promise<boolean>;
  // Runs a command inside the workspace. Policy-gated (allowlisted commands,
  // paths, sizes, durations — spec ID #17). The worker subprocess is rooted
  // at `this.path` and never inherits an unrestricted shell.
  run(command: string, args?: readonly string[], env?: Readonly<Record<string, string>>): Promise<RunResult>;
  // `git diff` for a scope: working tree (`git diff`), one ref
  // (`git diff <base>`), or two refs (`git diff <base> <head>`), with an
  // optional pathspec. Returns the raw diff.
  gitDiff(scope?: string | GitDiffScope): Promise<string>;
  /**
   * The paths a commit changed relative to another commit.
   *
   * Used to check that a proposed implementation commit actually carries
   * something. The working tree's status cannot answer that: a commit that
   * changes only the ticket body leaves the tree clean, so the tree looks
   * complete while the commit describes nothing.
   *
   * Null when the comparison could not be made (a non-git tree, a denied
   * command, a non-zero exit).
   */
  changedPaths(
    base: string,
    head: string,
  ): Promise<readonly string[] | null>;
  // Stages the given paths (or all changes when `paths` is undefined) and
  // commits with the message. Returns the commit result. Pass `paths` to
  // scope staging when the working tree has files outside the ticket's
  // scope (e.g. noise from `.env`, `.scratch`, or unrelated scaffold) —
  // the default `git add -A` would otherwise over-stage.
  commit(message: string, paths?: readonly string[], amend?: boolean): Promise<CommitResult>;
  // Full commit SHA at this workspace tree's HEAD (`git rev-parse HEAD`),
  // or `null` when the tree is not a git repository / has an unborn HEAD.
  // The dispatch verb's T11 guards (rerun tickets 06/07/13) evaluate
  // against the tree the worker commits in — in `worktree` routing that is
  // the per-ticket worktree, not the dispatch cwd — so both guard captures
  // flow through this method rather than shelling out at the verb layer.
  workingHeadSha(): Promise<string | null>;
  // The paths the working tree carries that the base commit does not
  // (modified or untracked), as `git status --porcelain -z` reports them.
  // `base` is the commit the caller checks the tree against — the proposed
  // T11 commit — so a file that commit does not carry shows up even when a
  // later commit added it. An empty list means the tree matches the base;
  // `null` means the engine cannot evaluate (a non-git tree, a denied
  // command, a non-zero exit) — the dispatch verb's T11
  // commit-completeness guard (`t11-commit-completeness/01`) reads it to
  // check that the commit carries the implementation, and records a note
  // when it cannot evaluate rather than passing the check silently.
  workingTreeStatus(
    base?: string,
  ): Promise<readonly WorkingTreeEntry[] | null>;
}