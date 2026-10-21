// T11 commit-completeness classifier (ticket `t11-commit-completeness/01`).
//
// The T11 newness guard (`lib/engine/verbs/dispatch.ts`) checks that the
// commit an implement dispatch proposes is new, descends from the spawn-time
// HEAD, and resolves to a commit object. It never checked that the commit
// *contains* the implementation. A dispatch that staged only the file it
// edited — and left the ticket's own test file untracked — produced a commit
// whose exact-commit pin described a tree the commit could not reproduce: the
// verify step then reported "17/17 green against commit X" while 7 of the 17
// cases came from a file X did not contain.
//
// This module answers one question: given the worker tree's uncommitted
// paths, which of them are implementation the T11 commit left behind?
//
// The rules, in order. **Noise wins**: a path that is noise is never drift,
// whatever the other rules say.
//
//   1. Noise. A path is noise when any of its segments starts with "." (so
//      `.git/`, `.scratch/`, `.todo.json`, `.env` are all noise) or when its
//      first segment is a dependency/build directory (`node_modules/`,
//      `dist/`, `build/`, `coverage/`, `out/`, `vendor/`). Noise is never
//      drift: the implement role stages around it by design, and the
//      workspace's file listing skips `node_modules` the same way. The dot
//      rule also covers tracked modifications under a dot directory (the
//      ticket body the engine appends its audit rows to is tracked and
//      modified on every dispatch), so a tracked modification there is noise
//      too — the price is that a tracked change under `.github/` is not
//      flagged.
//   2. A modification to a tracked file is drift. The commit is supposed to
//      carry every change to the files the tree already tracks.
//   3. An untracked file under a subdirectory whose extension is a source
//      extension is drift — that is the shape of a file the dispatch wrote
//      and did not commit.
//
// Known limitations:
//   - An untracked implementation file sitting directly at the repository
//     root is not flagged (rule 3 requires a directory component).
//   - A tracked modification under a dot directory is not flagged (rule 1
//     wins over rule 2).
//
// Pure functions — no engine-layer imports, no runtime dependency on the
// LangGraph or Vercel AI SDK.

/** One path the working tree carries that HEAD does not. */
export interface WorkingTreeEntry {
  /** Repo-relative POSIX path. */
  readonly path: string;
  /** True when git tracks the path (modified, staged, renamed). */
  readonly tracked: boolean;
}

/** Dependency / build directories that are never implementation. */
const NOISE_TOP_LEVEL_DIRECTORIES: readonly string[] = [
  "node_modules",
  "dist",
  "build",
  "coverage",
  "out",
  "vendor",
];

/** Extensions that mark a file as source (an untracked one is implementation). */
const SOURCE_EXTENSIONS: readonly string[] = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".rb",
  ".php",
  ".sh",
  ".bash",
  ".html",
  ".css",
  ".scss",
  ".sql",
  ".vue",
  ".svelte",
  ".cs",
  ".swift",
  ".dart",
  ".lua",
  ".ex",
  ".exs",
];

/**
 * The paths among a commit's changes that are not noise — that is, the
 * paths that make the commit an implementation rather than a bookkeeping
 * edit.
 *
 * A commit that changes nothing but the ticket body is an audit-only
 * commit. Naming it as a ticket's implementation commit makes the
 * verification's exact-commit pin describe a commit that carries no
 * implementation, which is the same class of defect as a commit that is
 * missing the implementation's test file.
 */
export function implementationBearingPaths(
  paths: readonly string[],
): string[] {
  return paths.filter((path) => !isNoisePath(path));
}

/**
 * Parses `git status --porcelain -z` output into working-tree entries.
 *
 * The NUL-delimited form (`-z`) is the machine-readable one: git does not
 * quote paths in it, so no C-style unquoting is needed. Each record is
 * `<XY> <path>`; `XY` is the index/worktree status pair (`??` marks an
 * untracked path). A rename or copy record is followed by a second record
 * holding the original path, which this parser skips.
 */
export function parsePorcelainStatus(stdout: string): WorkingTreeEntry[] {
  const entries: WorkingTreeEntry[] = [];
  const records = stdout.split("\0");
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i] ?? "";
    if (record.length < 4) continue;
    const xy = record.slice(0, 2);
    entries.push({ path: record.slice(3), tracked: xy !== "??" });
    // A rename/copy record is followed by the original path's record.
    if (xy[0] === "R" || xy[0] === "C") i += 1;
  }
  return entries;
}

/** True when the path is noise under rule 1. */
export function isNoisePath(path: string): boolean {
  const segments = path.split("/").filter((s) => s.length > 0);
  if (segments.length === 0) return true;
  if (segments.some((s) => s.startsWith("."))) return true;
  const first = segments[0]!;
  return NOISE_TOP_LEVEL_DIRECTORIES.includes(first);
}

/**
 * The dependency/build directories `git status` is asked to skip, so a tree
 * with an unignored `node_modules/` does not enumerate tens of thousands of
 * files the classifier would discard anyway.
 */
export const NOISE_PATHSPEC_EXCLUDES: readonly string[] =
  NOISE_TOP_LEVEL_DIRECTORIES.map((dir) => `:(exclude)${dir}`);

function isSourcePath(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot <= 0) return false;
  return SOURCE_EXTENSIONS.includes(path.slice(dot).toLowerCase());
}

/**
 * The implementation drift among the working tree's uncommitted paths: the
 * paths a T11 commit must carry (rules 2 and 3). Empty means the tree holds
 * nothing the commit left behind.
 */
export function implementationDrift(
  entries: readonly WorkingTreeEntry[],
): string[] {
  const drift: string[] = [];
  for (const entry of entries) {
    if (isNoisePath(entry.path)) continue;
    if (entry.tracked) {
      drift.push(entry.path);
      continue;
    }
    const hasDirectory = entry.path.includes("/");
    if (hasDirectory && isSourcePath(entry.path)) drift.push(entry.path);
  }
  return drift;
}
