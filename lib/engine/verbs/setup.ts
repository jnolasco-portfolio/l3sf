// `l3sf setup` — CLI launcher for the L3SF fork of `setup-matt-pocock-skills`
// (ticket 17). Interactive by default: from a TTY with no decision flags, the
// verb spawns `opencode tui` in the target repo with the harness env exported
// (same wiring as `l3sf tui`) and prints a banner naming the skill. The skill
// itself remains the source of truth for what gets written — the verb never
// embeds the interview.
//
// A `--non-interactive` escape hatch writes the per-target docs surface from
// explicit flags. Missing flags refuse with a typed JSON error. `--dry-run`
// prints intent without writing. `--force` overwrites existing docs files.
//
// Failure modes:
//   --non-interactive missing --tracker     → SETUP_TRACKER_REQUIRED, exit 1
//   --tracker=other without --tracker-desc  → SETUP_TRACKER_DESC_REQUIRED, exit 1
//   --labels=override in non-interactive    → SETUP_LABELS_OVERRIDE_REQUIRES_INTERACTIVE, exit 1
//   --labels missing                        → SETUP_LABELS_REQUIRED, exit 1
//   --layout missing                        → SETUP_LAYOUT_REQUIRED, exit 1
//   --agent-file=<not-claude-or-agents>     → SETUP_AGENT_FILE_INVALID, exit 1
//   agent-file write fails                  → SETUP_AGENT_FILE_WRITE_FAILED, exit 1
//   seed templates missing                  → SETUP_TEMPLATES_NOT_FOUND, exit 1
//   existing docs/agents/*.md without force → SETUP_FILES_EXIST, exit 1
//   non-git worktree                        → not_in_git_repo, exit 1 (T08)
//   non-TTY without --non-interactive       → SETUP_NOT_INTERACTIVE, exit 1
//   opencode bin not found                  → OPENCODE_BIN_NOT_FOUND, exit 1

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { resolveL3sfHome } from "../l3sf-home.ts";
import { resolveOpencodeBinary } from "../tui-runtime.ts";
import { writeRefusal } from "../ticket-index.ts";
import {
  ensureL3sfSkillRegistration,
  ensureTargetSkillRegistration,
} from "./opencode-skill-config.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

type Tracker = "github" | "gitlab" | "local" | "other";
type Labels = "keep" | "override";
type Layout = "single" | "multi";

interface SetupPlan {
  // Files that may be overwritten if they exist (refused without --force).
  readonly writes: ReadonlyArray<{
    readonly path: string;
    readonly source: string;
    readonly content: string;
  }>;
  // The agent file (AGENTS.md or CLAUDE.md) gets the `## Agent skills`
  // block merged in. This is always written; it never triggers
  // SETUP_FILES_EXIST because the verb preserves the surrounding prose.
  readonly agentMerge: {
    readonly path: string;
    readonly content: string;
  };
  readonly agentFile: "CLAUDE.md" | "AGENTS.md";
  // Path the verb resolves for `.env.example`. When the file is absent,
  // the stub is added to `writes`; when present, the verb skips it and
  // surfaces the path in the success/dry-run summary so the caller can
  // see why it was left alone. --force does NOT bypass the skip.
  readonly envExamplePath: string;
  readonly skippedEnvExample: boolean;
}

// `.env.example` template — provider/model env keys a fresh L3SF target
// needs before the first `l3sf run`. Comments mark each block so users
// pick one provider and remove (or comment out) the other. The template
// is commit-friendly (no real keys); users copy `.env.example` → `.env`
// (gitignored) and fill in the credentials.
const L3SF_ENV_EXAMPLE_STUB = `# L3SF provider/model env vars. Pick one provider and remove
# the unused block. .env.example is committed; copy to .env (gitignored)
# and fill in credentials before running \`l3sf run\`.
#
# The L3SF CLI auto-loads this file from the resolved target repo
# (lib/boot/dotenv.ts: loadDotenv before any verb runs). Already-set
# values from the parent shell win, so a CI runner with explicit env
# still overrides a stale .env.

# --- OpenAI-compatible gateway (default: local Lemonade) ---
L3SF_MODEL=openai/Ornith-1.5-35B-A3B-GGUF-Q4_K_M
L3SF_OPENAI_BASE_URL=http://localhost:13305/v1
L3SF_OPENAI_API_KEY=
L3SF_OPENAI_TIMEOUT_MS=1800000

# --- Anthropic (built-in adapter; no base URL needed) ---
# L3SF_MODEL=anthropic/claude-sonnet-4-5
# ANTHROPIC_API_KEY=
`;

// Drop the `.env.example` template at `repoPath/.env.example` when absent.
// Used by both the interactive and non-interactive paths so first-time
// bootstrap behavior is identical. Returns whether the file already
// existed (true) or was just written (false). --force does NOT overwrite
// — overwriting a user-edited template silently would be a footgun;
// delete the file and re-run `l3sf setup` to re-scaffold.
function ensureL3sfEnvExampleStub(repoPath: string): {
  readonly path: string;
  readonly existed: boolean;
} {
  const path = join(repoPath, ".env.example");
  if (existsSync(path)) return { path, existed: true };
  writeFileSync(path, L3SF_ENV_EXAMPLE_STUB);
  return { path, existed: false };
}

// Append a `.env` line to .gitignore when missing so users can copy
// .env.example → .env without committing real credentials. Idempotent —
// anchored on the leading `/.env` token (matches both `.env` and
// `.env.local`-style files that start with `.env`).
function appendEnvGitignoreEntry(repoPath: string): void {
  const gitignorePath = join(repoPath, ".gitignore");
  const existing = existsSync(gitignorePath)
    ? readFileSync(gitignorePath, "utf8")
    : "";
  if (existing.split("\n").some((line) => line.trimStart().startsWith("/.env"))) {
    return;
  }
  const sep = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
  const block = `${sep}# Local secrets; copy .env.example and fill in\n/.env\n`;
  writeFileSync(gitignorePath, existing + block);
}

// Interactive banner naming the skill the human should invoke. Single line.
const INTERACTIVE_BANNER =
  "l3sf setup: launching opencode tui — invoke the l3sf-setup-matt-pocock-skills skill to scaffold this repo's docs.\n";

// Resolve the per-target scaffold plan from explicit flags. Refuses with a
// typed JSON error if any required piece is missing. Returns the list of
// file writes plus the agent file to edit. Does not touch the filesystem.
function planWrites(args: {
  repo: string;
  l3sfHome: string;
  tracker: Tracker;
  trackerDesc: string | null;
  labels: Labels;
  layout: Layout;
  agentFileDefault: "claude" | "agents";
}): SetupPlan | { refusal: { code: string; message: string } } {
  const { repo, l3sfHome, tracker, trackerDesc, labels, layout, agentFileDefault } = args;

  // Validate --labels=override early: it's interactive-only by design.
  // The non-interactive path always uses the seed mapping. This check
  // runs before agent-file or template lookups so the user gets the
  // interactive-only signal regardless of target state.
  if (labels === "override") {
    return {
      refusal: {
        code: "SETUP_LABELS_OVERRIDE_REQUIRES_INTERACTIVE",
        message:
          "Refusing to run: --labels=override requires the interactive l3sf-setup-matt-pocock-skills interview. " +
          "Re-run without --non-interactive and pass --labels=override in the TUI.",
      },
    };
  }

  // Pick the agent file: CLAUDE.md wins if it already exists; else AGENTS.md.
  // When neither exists, the verb creates the one chosen by `--agent-file`
  // (default `agents`, mirroring the upstream skill's preference order).
  // The verb never refuses on "neither exists" in non-interactive mode —
  // the interactive path's "ask the human" is delegated to the skill.
  const claudePath = join(repo, "CLAUDE.md");
  const agentsPath = join(repo, "AGENTS.md");
  let agentFile: "CLAUDE.md" | "AGENTS.md";
  if (existsSync(claudePath)) agentFile = "CLAUDE.md";
  else if (existsSync(agentsPath)) agentFile = "AGENTS.md";
  else agentFile = agentFileDefault === "claude" ? "CLAUDE.md" : "AGENTS.md";

  // Resolve seed template paths from <L3SF_HOME>/skills/l3sf-setup-matt-pocock-skills/.
  const skillDir = join(l3sfHome, "skills", "l3sf-setup-matt-pocock-skills");
  const writes: Array<{ path: string; source: string; content: string }> = [];

  // docs/agents/issue-tracker.md
  const trackerTemplate = (() => {
    if (tracker === "github") return join(skillDir, "issue-tracker-github.md");
    if (tracker === "gitlab") return join(skillDir, "issue-tracker-gitlab.md");
    if (tracker === "local") return join(skillDir, "issue-tracker-local.md");
    return null; // 'other'
  })();
  if (tracker === "other") {
    // For 'other' the file is written from the user's freeform description,
    // not from a template. The description is used verbatim (the upstream
    // skill's "other" branch writes the file from scratch).
    writes.push({
      path: join(repo, "docs", "agents", "issue-tracker.md"),
      source: "<user description>",
      content: trackerDesc ?? "",
    });
  } else if (trackerTemplate === null || !existsSync(trackerTemplate)) {
    return {
      refusal: {
        code: "SETUP_TEMPLATES_NOT_FOUND",
        message: `Refusing to run: seed template not found at ${trackerTemplate ?? "<unknown>"}.`,
      },
    };
  } else {
    writes.push({
      path: join(repo, "docs", "agents", "issue-tracker.md"),
      source: trackerTemplate,
      content: readFileSync(trackerTemplate, "utf8"),
    });
  }

  // docs/agents/triage-labels.md (always written from the seed)
  const labelsTemplate = join(skillDir, "triage-labels.md");
  if (!existsSync(labelsTemplate)) {
    return {
      refusal: {
        code: "SETUP_TEMPLATES_NOT_FOUND",
        message: `Refusing to run: seed template not found at ${labelsTemplate}.`,
      },
    };
  }
  writes.push({
    path: join(repo, "docs", "agents", "triage-labels.md"),
    source: labelsTemplate,
    content: readFileSync(labelsTemplate, "utf8"),
  });

  // docs/agents/domain.md (single-context or multi-context shape)
  const domainTemplate = join(skillDir, "domain.md");
  if (!existsSync(domainTemplate)) {
    return {
      refusal: {
        code: "SETUP_TEMPLATES_NOT_FOUND",
        message: `Refusing to run: seed template not found at ${domainTemplate}.`,
      },
    };
  }
  // Both single and multi-context ship the same seed (GLOSSARY.md +
  // docs/adr/ at the root); the multi-context shape adds a GLOSSARY-MAP.md
  // but that's a follow-on the human authors. For v1 the seed is the
  // single-context template; the layout flag is recorded for future use.
  void layout;
  writes.push({
    path: join(repo, "docs", "agents", "domain.md"),
    source: domainTemplate,
    content: readFileSync(domainTemplate, "utf8"),
  });

  // AGENTS.md / CLAUDE.md gets the ## Agent skills block (idempotent: we
  // append or replace the block, not the rest of the file). The upstream
  // skill's rule is to keep the surrounding prose intact. The merge is
  // reported separately from `writes` so it doesn't trigger the
  // SETUP_FILES_EXIST refusal (merging is always safe).
  const agentPath = join(repo, agentFile);
  const existing = existsSync(agentPath)
    ? readFileSync(agentPath, "utf8")
    : "";
  const block = buildAgentSkillsBlock();
  const merged = mergeAgentSkillsBlock(existing, block);

  // `.env.example` — record intent to drop the provider/env template when
  // absent. The actual write happens in `applyPlan` (planning stays
  // filesystem-free per the function's contract). When the file exists the
  // verb leaves it alone and reports the skip in the success summary;
  // --force does not bypass the skip (overwriting a user-edited template
  // silently would be a footgun).
  const envExamplePath = join(repo, ".env.example");
  const skippedEnvExample = existsSync(envExamplePath);
  if (!skippedEnvExample) {
    writes.push({
      path: envExamplePath,
      source: "<builtin .env.example stub>",
      content: L3SF_ENV_EXAMPLE_STUB,
    });
  }

  return {
    writes,
    agentMerge: { path: agentPath, content: merged },
    agentFile,
    envExamplePath,
    skippedEnvExample,
  };
}

// Build the `## Agent skills` block per the upstream skill's rule: three
// short subsections (Issue tracker, Triage labels, Domain docs) plus the
// `See docs/agents/<name>.md` line each. The block is a fixed string so
// the verb doesn't need to read the SKILL.md at runtime.
function buildAgentSkillsBlock(): string {
  return [
    "## Agent skills",
    "",
    "### Issue tracker",
    "",
    "Local Markdown: issues live in `.scratch/<feature>/issues/`. See `docs/agents/issue-tracker.md`.",
    "",
    "### Triage labels",
    "",
    "Five canonical roles: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.",
    "",
    "### Domain docs",
    "",
    "Single-context layout: one GLOSSARY.md and docs/adr/ at the repo root. See `docs/agents/domain.md`.",
    "",
  ].join("\n");
}

// Replace or append the `## Agent skills` block in `existing`, preserving
// any prose before or after the block. If a block is already present, we
// replace just the block (between its `## Agent skills` heading and the
// next `## ` heading, or end of file).
function mergeAgentSkillsBlock(existing: string, block: string): string {
  const headingRe = /^## Agent skills\s*$/m;
  const match = headingRe.exec(existing);
  if (match === null) {
    // No existing block — append, with a separating blank line.
    const sep = existing.endsWith("\n") ? "\n" : "\n\n";
    return existing + sep + block;
  }
  // Find the end of the existing block: the next `## ` heading or EOF.
  const after = existing.slice(match.index + match[0].length);
  const nextHeading = /\n## (?!Agent skills)/.exec(after);
  const endOffset =
    nextHeading === null
      ? existing.length
      : match.index + match[0].length + (nextHeading.index ?? 0) + 1;
  const head = existing.slice(0, match.index);
  const tail = existing.slice(endOffset);
  const headSep = head.length === 0 || head.endsWith("\n") ? "" : "\n";
  const tailSep = tail.length === 0 || tail.startsWith("\n") ? "" : "\n";
  return head + headSep + block + tailSep + tail;
}

// Emit the would-write list on stdout and exit 0. The list is line-delimited
// JSON: one record per file, with `path`, `source`, and a short marker so
// scripts can grep for it. This shape matches the engine's `--format=json`
// convention used by other verbs.
function emitDryRun(
  args: VerbArgs,
  plan: SetupPlan,
): Promise<number> {
  const lines: string[] = [];
  for (const w of plan.writes) {
    lines.push(JSON.stringify({ kind: "would-write", path: w.path, source: w.source }));
  }
  lines.push(
    JSON.stringify({
      kind: "would-merge",
      path: plan.agentMerge.path,
    }),
  );
  if (plan.skippedEnvExample) {
    lines.push(
      JSON.stringify({
        kind: "would-skip",
        path: plan.envExamplePath,
        reason: "file already exists",
      }),
    );
  }
  args.stdout.write(lines.join("\n") + "\n");
  return Promise.resolve(0);
}

// Apply the plan: write each `writes` file (refused if it exists and
// --force was not passed), then merge the ## Agent skills block into the
// agent file. To preserve atomicity when the agent-file write fails
// (read-only file, unwritable parent), we probe the agent-file write
// FIRST and refuse before touching any docs/agents/*.md file. The merge
// write is then retried for real — if it still fails, the verb refuses
// and any docs writes that already happened stay (rare; the probe and
// the real write use the same code path).

// Auto-commit the staged scaffold when the repo is fresh (no commits yet).
// If git user config is missing, stage the files, print a helpful refusal,
// and return 1 so the verb halts before reporting success.
function autoCommit(repoPath: string, args: VerbArgs): void {
  const { status, stdout, stderr } = spawnSync(
    "git",
    ["rev-list", "--all", "--max-count=1"],
    { cwd: repoPath },
  );
  // Non-zero status or non-empty output means commits already exist.
  if (
    status !== 0 ||
    (stdout as Buffer).toString().trim().length > 0 ||
    (stderr as Buffer).toString().trim().length > 0
  )
    return;

  spawnSync("git", ["add", "."], { cwd: repoPath });
  const commitResult = spawnSync(
    "git",
    ["commit", "-q", "-m", "chore: initial commit with l3sf scaffold"],
    { cwd: repoPath },
  );
  if (commitResult.status !== 0) {
    const msg =
      ((commitResult.stderr as Buffer)?.toString() ?? "").trim() ||
      "Failed to run `git commit`. Configure git user.name and user.email, then retry.";
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "SETUP_AUTO_COMMIT_FAILED",
      message: msg,
    });
    // Stash the files so the user can commit manually.
    spawnSync("git", ["reset", "--soft", "HEAD"], { cwd: repoPath });
    throw new Error(msg);
  }
}

// Append the per-target opencode.json entry to <repo>/.gitignore. Creates the
// file when absent; skips the append when the entry is already present (NFR-4).
// The entry points at the absolute `<L3SF_HOME>` path baked into the per-target
// config; committing it would pin every developer to one install location.
// The comment must be on its own line: `.gitignore` has no trailing-comment
// syntax, so `pattern  # note` becomes the literal pattern and never matches.
const PER_TARGET_GITIGNORE_BLOCK =
  "# L3SF runtime artifact; machine-specific path\n/.opencode/opencode.json";
function appendPerTargetGitignoreEntry(repoPath: string): void {
  const gitignorePath = join(repoPath, ".gitignore");
  const existing = existsSync(gitignorePath)
    ? readFileSync(gitignorePath, "utf8")
    : "";
  // Match the emitted pattern line. Idempotency is anchored on the leading
  // `/.opencode/opencode.json` token so leading whitespace in the file does
  // not produce a duplicate.
  if (existing.split("\n").some((line) => line.trimStart().startsWith("/.opencode/opencode.json"))) {
    return;
  }
  const sep = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
  const block = `${sep}${PER_TARGET_GITIGNORE_BLOCK}\n`;
  writeFileSync(gitignorePath, existing + block);
}

async function applyPlan(
  args: VerbArgs,
  plan: SetupPlan,
  force: boolean,
  repoPath: string,
  l3sfHome: string,
): Promise<number> {
  for (const w of plan.writes) {
    if (existsSync(w.path) && !force) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "SETUP_FILES_EXIST",
        message:
          `Refusing to run: ${w.path} already exists. ` +
          "Pass --force to overwrite, or remove the file and re-run.",
      });
      return 1;
    }
  }
  // Probe the agent-file write first. mkdirSync the parent directory
  // (cheap, idempotent), then attempt a write of the planned content. If
  // it fails, refuse before touching docs/agents/*.md. The probe IS the
  // real write when the file doesn't already exist; when it does, the
  // probe may overwrite the existing file with the merged content, but
  // we keep that as the final state since the verb's success criterion
  // is "agent file is correct after applyPlan returns."
  mkdirSync(join(plan.agentMerge.path, ".."), { recursive: true });
  let agentWritten = false;
  try {
    writeFileSync(plan.agentMerge.path, plan.agentMerge.content);
    agentWritten = true;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "SETUP_AGENT_FILE_WRITE_FAILED",
      message:
        `Refusing to run: failed to write ${plan.agentMerge.path}: ` +
        (err instanceof Error ? err.message : String(err)),
    });
    return 1;
  }
  if (!agentWritten) {
    // Unreachable: writeFileSync either succeeds or throws. The flag is
    // here to keep TypeScript's control-flow analysis honest.
    return 1;
  }
  for (const w of plan.writes) {
    mkdirSync(join(w.path, ".."), { recursive: true });
    writeFileSync(w.path, w.content);
  }
  // Auto-commit when the target is a fresh git repo with an empty history.
  // If git user config is missing, stage the files and refuse with a clear message.
  autoCommit(repoPath, args);
  // Per-target opencode.json so the long-running opencode service picks up
  // L3SF skills from the target repo's cwd-relative config walk. The file
  // carries an absolute $L3SF_HOME path, so it must be added to .gitignore.
  ensureTargetSkillRegistration(l3sfHome, repoPath);
  appendPerTargetGitignoreEntry(repoPath);
  // `.env.example` is the committed template; `.env` carries real keys and
  // must be gitignored so a `cp .env.example .env && edit .env` never leaks.
  appendEnvGitignoreEntry(repoPath);
  args.stdout.write(
    JSON.stringify({
      kind: "wrote",
      files: [...plan.writes.map((w) => w.path), plan.agentMerge.path],
      ...(plan.skippedEnvExample ? { skipped: [".env.example"] } : {}),
    }) + "\n",
  );
  return 0;
}

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const repoPath = args.cwd;
  const flags = args.flags;
  const nonInteractive = flags["non-interactive"] === true;
  const dryRun = flags["dry-run"] === true;
  const force = flags["force"] === true;

  // TTY check for the interactive path. The router's git-toplevel
  // resolution already refused with `not_in_git_repo` if the cwd isn't
  // a git worktree, so by the time we reach here the path is valid.
  const isTTY =
    typeof (process.stdin as { isTTY?: boolean }).isTTY === "boolean"
      ? (process.stdin as { isTTY?: boolean }).isTTY === true
      : false;

  if (!nonInteractive) {
    // Interactive default: TTY + no decision flags → spawn opencode tui.
    // If stdin is not a TTY, refuse (the spawn would hang on stdin).
    if (!isTTY) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "SETUP_NOT_INTERACTIVE",
        message:
          "Refusing to run: stdin is not a TTY. Pass --non-interactive with " +
          "--tracker= --labels= --layout= [--force] [--dry-run], or run from a terminal.",
      });
      return 1;
    }
    return await spawnInteractiveTui(args, repoPath);
  }

  // Non-interactive path. Validate flags.
  const trackerRaw = flags["tracker"];
  const tracker: Tracker | null =
    trackerRaw === "github" ||
    trackerRaw === "gitlab" ||
    trackerRaw === "local" ||
    trackerRaw === "other"
      ? trackerRaw
      : null;
  if (tracker === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "SETUP_TRACKER_REQUIRED",
      message:
        "usage: l3sf setup --non-interactive --tracker=<github|gitlab|local|other> " +
        "--labels=<keep|override> --layout=<single|multi> [--tracker-desc=\"...\"] [--force] [--dry-run]",
    });
    return 1;
  }
  let trackerDesc: string | null = null;
  if (tracker === "other") {
    const descRaw = flags["tracker-desc"];
    const desc = typeof descRaw === "string" ? descRaw.trim() : "";
    if (desc.length === 0) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "SETUP_TRACKER_DESC_REQUIRED",
        message:
          "Refusing to run: --tracker=other requires --tracker-desc=\"...\" with a one-paragraph description of the tracker workflow.",
      });
      return 1;
    }
    trackerDesc = desc;
  }

  const labelsRaw = flags["labels"];
  const labels: Labels | null =
    labelsRaw === "keep" || labelsRaw === "override" ? labelsRaw : null;
  if (labels === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "SETUP_LABELS_REQUIRED",
      message:
        "Refusing to run: --labels=<keep|override> is required in non-interactive mode.",
    });
    return 1;
  }

  const layoutRaw = flags["layout"];
  const layout: Layout | null =
    layoutRaw === "single" || layoutRaw === "multi" ? layoutRaw : null;
  if (layout === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "SETUP_LAYOUT_REQUIRED",
      message:
        "Refusing to run: --layout=<single|multi> is required in non-interactive mode.",
    });
    return 1;
  }

  // --agent-file: default `agents` (matching the upstream skill's
  // preference order). Invalid values refuse; missing flag == `agents`.
  const agentFileRaw = flags["agent-file"];
  let agentFileDefault: "claude" | "agents" = "agents";
  if (agentFileRaw === "claude" || agentFileRaw === "agents") {
    agentFileDefault = agentFileRaw;
  } else if (typeof agentFileRaw === "string" && agentFileRaw.length > 0) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "SETUP_AGENT_FILE_INVALID",
      message:
        `Refusing to run: --agent-file=<value> must be 'claude' or 'agents'; got '${agentFileRaw}'.`,
    });
    return 1;
  }
  // Note: bare `--agent-file` (boolean true) and missing flag both default
  // to 'agents'. We only refuse on a non-empty string that isn't a known
  // value.

  const l3sfHome = resolveL3sfHome().resolved;
  const planned = planWrites({
    repo: repoPath,
    l3sfHome,
    tracker,
    trackerDesc,
    labels,
    layout,
    agentFileDefault,
  });

  if ("refusal" in planned) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: planned.refusal.code,
      message: planned.refusal.message,
    });
    return 1;
  }

  if (dryRun) {
    return emitDryRun(args, planned);
  }

  return await applyPlan(args, planned, force, repoPath, l3sfHome);
};

// Spawn `opencode tui` in the target repo with the harness env exported.
// Mirrors `lib/engine/verbs/tui.ts`; the only difference is the banner.
async function spawnInteractiveTui(
  args: VerbArgs,
  repoPath: string,
): Promise<number> {
  let opencodeBin: string;
  try {
    opencodeBin = resolveOpencodeBinary();
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "OPENCODE_BIN_NOT_FOUND",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
  const l3sfHome = resolveL3sfHome().resolved;
  ensureL3sfSkillRegistration(l3sfHome);
  // Per-target opencode.json so the long-running opencode service picks up
  // L3SF skills in the target repo. .gitignore is appended so the absolute
  // $L3SF_HOME path is not committed.
  ensureTargetSkillRegistration(l3sfHome, repoPath);
  appendPerTargetGitignoreEntry(repoPath);
  // Drop the .env.example template before the TUI starts so it lands
  // regardless of how the interview ends (success, cancellation, opencode
  // not installed). Idempotent — skipped when the user already owns the
  // file.
  ensureL3sfEnvExampleStub(repoPath);
  // `.env` carries real keys; keep it out of the next `git add`.
  appendEnvGitignoreEntry(repoPath);

  args.stdout.write(INTERACTIVE_BANNER);

  // Spawn opencode with no subcommand: `opencode` opens the TUI in cwd by
  // default. Passing `tui` as argv[0] crashes some Bun-bundled opencode
  // builds (ENOENT: chdir '<cwd>' -> 'tui' inside the binary), so we omit it.
  // `ensureL3sfSkillRegistration` wrote `<L3SF_HOME>/.opencode/opencode.json`
  // with a `skills: ["<L3SF_HOME>/skills"]` array. With `OPENCODE_CONFIG_DIR`
  // pointing at that directory, opencode loads the harness config and the
  // background service's watcher re-scans on every config tick — L3SF skills
  // become visible without polluting a global opencode config.
  const child = spawn(opencodeBin, [], {
    cwd: repoPath,
    // Inherit stdin/stdout so the TUI can talk to the user's terminal
    // directly; pipe stderr so we can capture it and surface it on the
    // parent's stderr when the child exits non-zero (otherwise a failed
    // spawn looks like a raw trace with no signal of where it came from).
    stdio: ["inherit", "inherit", "pipe"],
    env: {
      ...process.env,
      OPENCODE_CONFIG_DIR: `${l3sfHome}/.opencode`,
      OPENCODE_PERMISSION: JSON.stringify({
        external_directory: "allow",
        doom_loop: "allow",
      }),
    },
  });
  return await new Promise<number>((resolve) => {
    let capturedStderr = "";
    if (child.stderr) {
      child.stderr.on("data", (chunk) => {
        capturedStderr += chunk.toString();
      });
    }
    child.on("close", (code) => {
      if ((code ?? 0) !== 0 && capturedStderr.length > 0) {
        args.stderr.write(
          `l3sf setup: opencode exited with code ${code}:\n${capturedStderr}\n`,
        );
      }
      resolve(code ?? 0);
    });
    child.on("error", (err) => {
      args.stderr.write(`l3sf setup: opencode spawn failed: ${err.message}\n`);
      resolve(1);
    });
  });
}