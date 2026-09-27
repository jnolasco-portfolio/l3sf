// `dsf setup` — CLI launcher for the DSF fork of `setup-matt-pocock-skills`
// (ticket 17). Interactive by default: from a TTY with no decision flags, the
// verb spawns `opencode tui` in the target repo with the harness env exported
// (same wiring as `dsf tui`) and prints a banner naming the skill. The skill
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
//   no CLAUDE.md or AGENTS.md               → SETUP_NO_AGENT_FILE, exit 1
//   seed templates missing                  → SETUP_TEMPLATES_NOT_FOUND, exit 1
//   existing docs/agents/*.md without force → SETUP_FILES_EXIST, exit 1
//   non-git worktree                        → not_in_git_repo, exit 1 (T08)
//   non-TTY without --non-interactive       → SETUP_NOT_INTERACTIVE, exit 1
//   opencode bin not found                  → OPENCODE_BIN_NOT_FOUND, exit 1

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { resolveDsfHome } from "../dsf-home.ts";
import { resolveOpencodeBinary } from "../tui-runtime.ts";
import { writeRefusal } from "../ticket-index.ts";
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
}

// Interactive banner naming the skill the human should invoke. Single line.
const INTERACTIVE_BANNER =
  "dsf setup: launching opencode tui — invoke the setup-matt-pocock-skills skill to scaffold this repo's docs.\n";

// Resolve the per-target scaffold plan from explicit flags. Refuses with a
// typed JSON error if any required piece is missing. Returns the list of
// file writes plus the agent file to edit. Does not touch the filesystem.
function planWrites(args: {
  repo: string;
  dsfHome: string;
  tracker: Tracker;
  trackerDesc: string | null;
  labels: Labels;
  layout: Layout;
}): SetupPlan | { refusal: { code: string; message: string } } {
  const { repo, dsfHome, tracker, trackerDesc, labels, layout } = args;

  // Validate --labels=override early: it's interactive-only by design.
  // The non-interactive path always uses the seed mapping. This check
  // runs before agent-file or template lookups so the user gets the
  // interactive-only signal regardless of target state.
  if (labels === "override") {
    return {
      refusal: {
        code: "SETUP_LABELS_OVERRIDE_REQUIRES_INTERACTIVE",
        message:
          "Refusing to run: --labels=override requires the interactive setup-matt-pocock-skills interview. " +
          "Re-run without --non-interactive and pass --labels=override in the TUI.",
      },
    };
  }

  // Pick the agent file: CLAUDE.md wins if it already exists; else AGENTS.md.
  // If neither exists, refuse — the verb never creates the agent file from
  // scratch (the human should write the surrounding content).
  const claudePath = join(repo, "CLAUDE.md");
  const agentsPath = join(repo, "AGENTS.md");
  let agentFile: "CLAUDE.md" | "AGENTS.md";
  if (existsSync(claudePath)) agentFile = "CLAUDE.md";
  else if (existsSync(agentsPath)) agentFile = "AGENTS.md";
  else {
    return {
      refusal: {
        code: "SETUP_NO_AGENT_FILE",
        message:
          `Refusing to run: no CLAUDE.md or AGENTS.md at ${repo}. ` +
          "Create one (the surrounding prose is yours), then re-run.",
      },
    };
  }

  // Resolve seed template paths from <DSF_HOME>/skills/setup-matt-pocock-skills/.
  const skillDir = join(dsfHome, "skills", "setup-matt-pocock-skills");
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
  // Both single and multi-context ship the same seed (CONTEXT.md +
  // docs/adr/ at the root); the multi-context shape adds a CONTEXT-MAP.md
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

  return {
    writes,
    agentMerge: { path: agentPath, content: merged },
    agentFile,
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
    "Single-context layout: one CONTEXT.md and docs/adr/ at the repo root. See `docs/agents/domain.md`.",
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
  args.stdout.write(lines.join("\n") + "\n");
  return Promise.resolve(0);
}

// Apply the plan: write each `writes` file (refused if it exists and
// --force was not passed), then merge the ## Agent skills block into the
// agent file (always; merging preserves surrounding prose).
async function applyPlan(
  args: VerbArgs,
  plan: SetupPlan,
  force: boolean,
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
  for (const w of plan.writes) {
    mkdirSync(join(w.path, ".."), { recursive: true });
    writeFileSync(w.path, w.content);
  }
  mkdirSync(join(plan.agentMerge.path, ".."), { recursive: true });
  writeFileSync(plan.agentMerge.path, plan.agentMerge.content);
  args.stdout.write(
    JSON.stringify({
      kind: "wrote",
      files: [...plan.writes.map((w) => w.path), plan.agentMerge.path],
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
        "usage: dsf setup --non-interactive --tracker=<github|gitlab|local|other> " +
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

  const dsfHome = resolveDsfHome().resolved;
  const planned = planWrites({
    repo: repoPath,
    dsfHome,
    tracker,
    trackerDesc,
    labels,
    layout,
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

  return await applyPlan(args, planned, force);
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
  const dsfHome = resolveDsfHome().resolved;

  args.stdout.write(INTERACTIVE_BANNER);

  const child = spawn(opencodeBin, ["tui"], {
    cwd: repoPath,
    stdio: "inherit",
    env: {
      ...process.env,
      OPENCODE_CONFIG_DIR: `${dsfHome}/.opencode`,
      OPENCODE_PERMISSION: JSON.stringify({
        external_directory: "allow",
        doom_loop: "allow",
      }),
    },
  });
  return await new Promise<number>((resolve) => {
    child.on("close", (code) => resolve(code ?? 0));
    child.on("error", (err) => {
      args.stderr.write(`dsf setup: opencode spawn failed: ${err.message}\n`);
      resolve(1);
    });
  });
}