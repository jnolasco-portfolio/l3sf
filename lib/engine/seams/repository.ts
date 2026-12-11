// Repository seam (spec ID #16, #20; ticket 01). `Repository` owns branch and
// merge operations — logic today scattered across the merge verb and the
// permission blocks, consolidated behind one typed surface (spec
// Implementation Decision 8). Current scope keeps the surface minimal
// (`createBranch`, `merge`); `push`, `fetch`, and `clone` are deferred.
//
// The deterministic `merge` subgraph (ticket 09) runs through
// `Repository.merge()` — no LLM, no tool surface.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI SDK.
import { z } from "zod";

// The Zod schema for a repository's *config* (validated from
// `l3sf.config.json` + per-call options).
export const RepositoryConfigSchema = z
  .object({
    // The base branch new feature branches split from. Defaults to the
    // repo's current branch (or `main` when unborn).
    baseBranch: z.string().min(1).optional(),
  })
  .strict();

export type RepositoryConfig = z.infer<typeof RepositoryConfigSchema>;

export interface CreateBranchResult {
  readonly name: string;
  // The base branch's HEAD the new branch pointed at.
  readonly baseSha: string;
}

export interface MergeResult {
  readonly merged: boolean;
  // The merge commit SHA when `merged` is true.
  readonly sha?: string;
  // Present when the merge did not complete cleanly (conflict / refusal),
  // carrying the reason.
  readonly reason?: string;
  // True when the merge was refused because of a conflict that a human must
  // resolve.
  readonly conflict?: boolean;
}

export interface Repository {
  // The absolute path of the working repo (the workspace path or the
  // worktree's git dir).
  readonly path: string;

  createBranch(name: string, baseBranch?: string): Promise<CreateBranchResult>;
  // Bug 06 fix: returns true iff `branch` exists as a local ref. The merge
  // subgraph uses this to detect "the per-ticket branch was never created
  // because the implement role committed to the integration branch" and
  // fall back to the ancestor check.
  branchExists(branch: string): Promise<boolean>;
  // Bug 06 fix: returns true iff `sha` is an ancestor of (or equal to)
  // `ref`. Lets the merge subgraph recognise an already-merged approved
  // commit when the source branch is missing.
  isAncestor(sha: string, ref: string): Promise<boolean>;
  // Merges `branch` into `into` (default: the configured base branch or the
  // repo's current branch). Validates the result and reports conflicts.
  merge(branch: string, into?: string): Promise<MergeResult>;
}