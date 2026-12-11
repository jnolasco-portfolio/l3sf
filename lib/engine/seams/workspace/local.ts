// LocalWorkspace (ticket 01, spec Implementation Decision 7). The default
// `Workspace` implementation: roots every file and shell operation at the
// dispatch's `cwd` and runs commands through the engine's `spawn.run`
// helper — today's behaviour, now behind the typed seam. A `PolicyGate`
// wraps every `run`/`applyPatch`/read call; the pre-ticket-12 default is
// `allowAllGate` (the allowlist enforcement config lands with ticket 12).
//
// No code path here hands the agent an unrestricted shell: `run` routes
// through `spawn.run` with a fixed cwd + argv, and the gate gets the final
// word.
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import { unlinkSync } from "node:fs";

import {
  run as spawnRun,
  TOOL_IDLE_TIMEOUT_MS,
  type SpawnOptions,
} from "../../spawn.ts";
import {
  allowAllGate,
  PolicyDeniedError,
  type PolicyGate,
  type PolicyVerdict,
} from "../policy-gate.ts";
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
import {
  isNoisePath,
  parsePorcelainStatus,
  NOISE_PATHSPEC_EXCLUDES,
} from "../../t11-commit-completeness.ts";

export interface LocalWorkspaceOptions {
  /** Root of the workspace. Defaults to `process.cwd()`. */
  readonly cwd?: string;
  /** Subprocess runner override (test seam). Defaults to `spawn.run`. */
  readonly runner?: (options: SpawnOptions) => Promise<RunResult>;
  /** Policy gate consulted by `run`/`applyPatch`. Defaults to allow-all. */
  readonly policyGate?: PolicyGate;
  readonly config?: WorkspaceConfig;
}

/** Thrown when a workspace op tries to escape the workspace root. */
export class WorkspaceEscapeError extends Error {
  readonly path: string;
  constructor(path: string, root: string) {
    super(
      `workspace escape denied: '${path}' resolves outside workspace root '${root}'`,
    );
    this.name = "WorkspaceEscapeError";
    this.path = path;
  }
}

// Resolves a workspace-relative (or absolute) path inside the root. Throws
// when the resolved path would escape the root (spec ID #20: tools can never
// write outside the worktree without an explicit per-ticket policy override).
function resolveInside(root: string, relPath: string): string {
  const candidate = isAbsolute(relPath) ? relPath : resolve(root, relPath);
  const rootPrefix = root.endsWith("/") ? root : `${root}/`;
  const normalized = resolve(candidate);
  if (normalized !== root && !normalized.startsWith(rootPrefix)) {
    throw new WorkspaceEscapeError(relPath, root);
  }
  return normalized;
}

export class LocalWorkspace implements Workspace {
  readonly path: string;
  private readonly runner: (options: SpawnOptions) => Promise<RunResult>;
  private readonly gate: PolicyGate;
  private readonly maxReadBytes: number | undefined;

  constructor(options: LocalWorkspaceOptions = {}) {
    this.path = resolve(options.cwd ?? process.cwd());
    this.runner = options.runner ?? spawnRun;
    this.gate = options.policyGate ?? allowAllGate;
    this.maxReadBytes = options.config?.maxReadBytes;
  }

  // Throws `PolicyDeniedError` on a deny/ask verdict so the tool-loop turns
  // it into a user-visible message. `true` verdicts proceed.
  private assertAllowed(op: {
    tool: string;
    command?: string;
    path?: string;
    sizeBytes?: number;
    durationMs?: number;
  }): void {
    const verdict: boolean | PolicyVerdict = this.gate.allow(op);
    if (verdict === true) return;
    if (typeof verdict === "object" && verdict.allow === true) return;
    const denied = verdict as Extract<PolicyVerdict, { allow: false }>;
    throw new PolicyDeniedError(op, denied.kind, denied.reason ?? `denied ${op.tool}`);
  }

  async readFile(relPath: string): Promise<string> {
    const abs = resolveInside(this.path, relPath);
    this.assertAllowed({ tool: "read_file", path: abs });
    // A directory is a legitimate thing to probe, and a survey of a
    // repository WILL probe one — "what is in here" is the first question
    // a role asks. `readFile` on a directory throws EISDIR, which reads
    // as the tool failing rather than as an answer about the path, and a
    // role that cannot tell the two apart retries and then gives up.
    const stats = await stat(abs);
    if (stats.isDirectory()) {
      return (
        `\`${relPath}\` is a directory, not a file. ` +
        `Use search_files to list the paths under it.`
      );
    }
    const content = await readFile(abs, "utf8");
    return this.maxReadBytes !== undefined && content.length > this.maxReadBytes
      ? content.slice(0, this.maxReadBytes)
      : content;
  }

  async writeFile(relPath: string, content: string): Promise<void> {
    const abs = resolveInside(this.path, relPath);
    this.assertAllowed({ tool: "write_file", path: abs });
    // The parent directory is created when it does not exist. A role writing
    // a file into a new directory had no other route: `write_file` failed
    // with ENOENT, and the role's only way forward was to write a setup
    // script and run it — two steps and a file on disk for a directory.
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  }

  async editFile(
    relPath: string,
    oldText: string,
    newText: string,
  ): Promise<boolean> {
    const abs = resolveInside(this.path, relPath);
    this.assertAllowed({ tool: "edit_file", path: abs });
    if (oldText.length === 0) {
      throw new Error("edit_file: the text to replace is empty");
    }
    const content = await readFile(abs, "utf8");
    const index = content.indexOf(oldText);
    if (index === -1) return false;
    // More than one occurrence: the tool must not guess which was meant.
    if (content.indexOf(oldText, index + oldText.length) !== -1) return false;
    await writeFile(
      abs,
      content.slice(0, index) + newText + content.slice(index + oldText.length),
      "utf8",
    );
    return true;
  }

  async listFiles(relPath?: string): Promise<readonly FileEntry[]> {
    const abs = relPath === undefined ? this.path : resolveInside(this.path, relPath);
    this.assertAllowed({ tool: "list_files", path: abs });
    const walk = async (dir: string): Promise<FileEntry[]> => {
      const entries = await readdir(dir, { withFileTypes: true });
      const out: FileEntry[] = [];
      for (const entry of entries) {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === ".git" || entry.name === "node_modules") continue;
          out.push(...(await walk(full)));
        } else {
          const s = await stat(full);
          out.push({ path: relative(this.path, full), sizeBytes: s.size });
        }
      }
      return out.sort((a, b) => (a.path < b.path ? -1 : 1));
    };
    const s = await stat(abs);
    return s.isDirectory()
      ? walk(abs)
      : [{ path: relative(this.path, abs), sizeBytes: s.size }];
  }

  async searchContent(pattern: string, relPath?: string): Promise<readonly string[]> {
    const abs = relPath === undefined ? this.path : resolveInside(this.path, relPath);
    this.assertAllowed({ tool: "search_content", path: abs });
    const re = new RegExp(pattern);
    const files = await this.listFiles(relPath);
    const hits: string[] = [];
    for (const file of files) {
      const content = await this.readFile(file.path).catch(() => "");
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        if (re.test(lines[i]!)) {
          hits.push(`${file.path}:${i + 1}:${lines[i]}`);
        }
      }
    }
    return hits;
  }

  async applyPatch(patch: Patch): Promise<void> {
    this.assertAllowed({ tool: "apply_patch", path: patch.to });
    // `git apply` semantics with a tempfile payload (the spawn helper has no
    // stdin channel; a tempfile keeps the subprocess argv clean).
    //
    // `git apply` requires the payload to end in a newline; a diff whose final
    // line is unterminated is rejected as `corrupt patch at <tmp>:N`. Models
    // routinely emit the `patch` argument without a trailing newline, so
    // normalise here rather than surfacing an unrecoverable tool error (QA
    // 2026-10-16-full, bug 04).
    const diff = patch.diff.endsWith("\n") ? patch.diff : `${patch.diff}\n`;
    const tmp = join(tmpdir(), `.l3sf-patch-${randomUUID()}.diff`);
    await writeFile(tmp, diff, "utf8");
    try {
      const result = await this.run("git", ["apply", "--whitespace=nowarn", tmp]);
      if (result.exitCode !== 0) {
        throw new Error(
          `applyPatch failed: git apply exited ${result.exitCode}: ${result.stderr.slice(0, 500)}`,
        );
      }
    } finally {
      try {
        unlinkSync(tmp);
      } catch {
        // best-effort cleanup
      }
    }
  }

  async run(
    command: string,
    args: readonly string[] = [],
    env?: Readonly<Record<string, string>>,
  ): Promise<RunResult> {
    const signature = [command, ...args].slice(0, 3).join(" ");
    this.assertAllowed({ tool: "run", command: signature });
    const result = await this.runner({
      command,
      args: [...args],
      env: env !== undefined ? { ...env } : undefined,
      cwd: this.path,
      // A role's tool command is not an agent spawn: two minutes of silence
      // means it is hung, not thinking. Without this it inherited the 1,800 s
      // agent timeout and a single hung command outlived the role's whole
      // wall-clock budget (corridor-2026-10-22/10).
      idleTimeoutMs: TOOL_IDLE_TIMEOUT_MS,
    });
    if (!result.killedByTimeout) {
      return result;
    }
    // Say what happened. `killedByTimeout: true` with empty output reads as
    // "no result" to the model; the command, the silence and the fact that a
    // timeout — not an exit code — ended it are the usable part.
    const note =
      `[l3sf] killed after ${Math.round(result.durationMs / 1000)}s with no output: ` +
      `${command} ${args.join(" ")}`.trim() +
      " — a command silent that long is hung (a server left listening, a prompt " +
      "waiting on stdin). It was stopped so it cannot consume the dispatch's budget; " +
      "run it differently or do not run it again.";
    return {
      ...result,
      stderr: result.stderr.length > 0 ? `${result.stderr}\n${note}` : note,
    };
  }

  async changedPaths(
    base: string,
    head: string,
  ): Promise<readonly string[] | null> {
    this.assertAllowed({ tool: "git_diff" });
    const result = await this.run("git", [
      "diff",
      "--name-only",
      "--no-color",
      base,
      head,
    ]);
    if (result.exitCode !== 0) return null;
    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  async gitDiff(scope?: string | GitDiffScope): Promise<string> {
    this.assertAllowed({ tool: "git_diff" });
    const args = ["diff", "--no-color"];
    if (typeof scope === "string") {
      if (scope.length > 0) args.push("--", scope);
    } else if (scope !== undefined) {
      const { base, head, pathspec } = scope;
      if (base !== undefined && head !== undefined) args.push(base, head);
      else if (base !== undefined) args.push(base);
      if (pathspec !== undefined) args.push("--", pathspec);
    }
    const result = await this.run("git", args);
    return result.stdout;
  }

  async commit(
    message: string,
    paths?: readonly string[],
    amend: boolean = false,
  ): Promise<CommitResult> {
    this.assertAllowed({ tool: "create_commit" });
    // When `paths` is provided, scope the staging to those paths so the
    // working tree's unrelated noise (.env, .scratch, scaffold the agent
    // didn't touch) doesn't get swept into the commit. `git add -A` without
    // `--` would still pick up everything.
    const addArgs =
      paths !== undefined && paths.length > 0
        ? ["add", "-A", "--", ...paths]
        : ["add", "-A"];
    const add = await this.run("git", addArgs);
    if (add.exitCode !== 0) {
      throw new Error(
        `commit failed: git add exited ${add.exitCode}: ${add.stderr.slice(0, 300)}`,
      );
    }
    const commitArgs = amend ? ["commit", "--amend", "-m", message] : ["commit", "-m", message];
    const result = await this.run("git", commitArgs);
    if (result.exitCode !== 0) {
      throw new Error(
        `commit failed: git commit exited ${result.exitCode}: ${result.stderr.slice(0, 300)}`,
      );
    }
    const rev = await this.run("git", ["rev-parse", "HEAD"]);
    const sha = rev.stdout.trim();
    const files = (
      await this.run("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha])
    ).stdout
      .split("\n")
      .filter((l) => l.length > 0);
    return { sha, files };
  }

  // Rerun ticket 13 (O2): the T11 guards evaluate against the tree the
  // worker commits in. Routed through the same gated `run` as `commit`'s
  // internals; a non-repo tree (or a policy denying `git rev-parse`) yields
  // `null`, which both guards treat as "cannot evaluate" no-op.
  workingHeadSha(): Promise<string | null> {
    return this.resolveHeadSha();
  }

  private async resolveHeadSha(): Promise<string | null> {
    const rev = await this.run("git", ["rev-parse", "--verify", "--quiet", "HEAD"]);
    if (rev.exitCode !== 0) return null;
    const sha = rev.stdout.trim();
    return sha.length > 0 ? sha : null;
  }

  // The paths the working tree carries that the base commit does not. A
  // non-repo tree, a policy denying `git status`, or a non-zero exit all
  // yield `null` — the T11 commit-completeness guard treats that as "cannot
  // evaluate" and records a note rather than passing the check silently.
  //
  // Two git reads, one per half of the answer:
  //   - untracked paths come from `git status --porcelain -z`, whose
  //     collapsed untracked directories (`?? tests/`) are expanded with a
  //     second read only when the directory is not noise — the collapsed
  //     form would hide the very file the guard exists to find, and the
  //     expanded form over every file would enumerate a whole unignored
  //     `node_modules/`;
  //   - tracked paths come from `git diff --name-only <base>`, which
  //     compares the base commit's tree to the working tree. `base` is the
  //     commit the caller checks the tree against (the proposed T11 commit);
  //     omitted, the comparison is against HEAD.
  //
  // `-z` is the NUL-delimited machine-readable form — git does not quote
  // paths in it. The dependency/build directories are excluded from the
  // pathspec so an unignored `node_modules/` costs one line, not thousands.
  async workingTreeStatus(
    base?: string,
  ): Promise<readonly WorkingTreeEntry[] | null> {
    const excludes = [".", ...NOISE_PATHSPEC_EXCLUDES];
    const untracked: WorkingTreeEntry[] = [];
    let status: RunResult;
    try {
      status = await this.run("git", [
        "status",
        "--porcelain",
        "-z",
        "--",
        ...excludes,
      ]);
    } catch {
      return null;
    }
    if (status.exitCode !== 0) return null;
    for (const entry of parsePorcelainStatus(status.stdout)) {
      if (entry.tracked) continue;
      if (!entry.path.endsWith("/")) {
        untracked.push(entry);
        continue;
      }
      // A collapsed untracked directory — expand it unless it is noise.
      const dir = entry.path.slice(0, -1);
      if (isNoisePath(dir)) continue;
      let inside: RunResult;
      try {
        inside = await this.run("git", [
          "status",
          "--porcelain",
          "-z",
          "--untracked-files=all",
          "--",
          dir,
        ]);
      } catch {
        continue;
      }
      if (inside.exitCode !== 0) continue;
      for (const child of parsePorcelainStatus(inside.stdout)) {
        if (!child.tracked) untracked.push(child);
      }
    }

    let diff: RunResult;
    try {
      diff = await this.run("git", [
        "diff",
        "--name-only",
        "-z",
        base ?? "HEAD",
        "--",
        ...excludes,
      ]);
    } catch {
      return null;
    }
    if (diff.exitCode !== 0) return null;
    const tracked: WorkingTreeEntry[] = [];
    for (const path of diff.stdout.split("\0")) {
      if (path.length === 0) continue;
      tracked.push({ path, tracked: true });
    }
    return [...untracked, ...tracked];
  }
}