// `dsf scaffold --repo=<path>` — write the per-target matt-pocock compatibility
// surface (ADR-0009, ticket 10). Writes `AGENTS.md` (with the `## Agent
// skills` block per the DSF fork of `setup-matt-pocock-skills`), and the
// three `docs/agents/{issue-tracker,triage-labels,domain}.md` files. If
// `CLAUDE.md` already exists, edits it and never creates `AGENTS.md`. The
// verb runs idempotently and refuses with `shadowed_by_project_opencode`
// when the target repo carries `.opencode/agents/dsf-*.md` or matching DSF-
// runtime skill folders, since those would shadow the harness's agents and
// skills.
//
// Failure modes:
//   SHADOWED_BY_PROJECT_OPENCODE  — the target carries `.opencode/agents/
//                                   dsf-*.md` or matching DSF-runtime skill
//                                   folders; the harness refuses to scaffold
//                                   a target that would have its agents/
//                                   skills shadowed.
//   WRITE_FAILED                  — a scaffold file could not be written
//                                   (permissions, disk full, etc.).
//
// The verb does NOT copy DSF's `bin/`, `lib/`, `.opencode/agents/`, or
// `.opencode/skills/` into the target — those are harness-side files only.
// The `--repo=<path>` plumbing is in the router (T08); this verb reads it
// from `args.cwd`.
import { join } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

import { writeRefusal } from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

const DSF_RUNTIME_SKILL_NAMES = [
  "triage",
  "refine",
  "implement",
  "review",
  "verify",
  "merge",
] as const;

// The default scaffold content for each file the verb writes. The DSF fork
// of `setup-matt-pocock-skills` owns the canonical text; this verb is the
// programmatic carrier, so the content lives here and stays in lock-step
// with the skill. A future ticket that upgrades the skill content mirrors
// the change here.
const AGENTS_BLOCK = `## Agent skills

### Issue tracker

Issues live as markdown files under \`.scratch/<feature>/issues/<NN>-<slug>.md\`. See \`docs/agents/issue-tracker.md\`.

### Triage labels

The five canonical triage roles from the matt pocock \`triage\` skill: \`needs-triage\`, \`needs-info\`, \`ready-for-agent\`, \`ready-for-human\`, \`wontfix\`. See \`docs/agents/triage-labels.md\`.

### Domain docs

Single-context layout — one \`CONTEXT.md\` and \`docs/adr/\` at the repo root. See \`docs/agents/domain.md\`.
`;

const CLAUDE_BLOCK = `## Agent skills

### Issue tracker

Issues live as markdown files under \`.scratch/<feature>/issues/<NN>-<slug>.md\`. See \`docs/agents/issue-tracker.md\`.

### Triage labels

The five canonical triage roles from the matt pocock \`triage\` skill: \`needs-triage\`, \`needs-info\`, \`ready-for-agent\`, \`ready-for-human\`, \`wontfix\`. See \`docs/agents/triage-labels.md\`.

### Domain docs

Single-context layout — one \`CONTEXT.md\` and \`docs/adr/\` at the repo root. See \`docs/agents/domain.md\`.
`;

const ISSUE_TRACKER_CONTENT = `# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in \`.scratch/\`.

## Conventions

- One feature per directory: \`.scratch/<feature-slug>/\`
- The spec is \`.scratch/<feature-slug>/spec.md\`
- Implementation issues are one file per ticket at \`.scratch/<feature-slug>/issues/<NN>-<slug>.md\`, numbered from \`01\`, never a single combined tickets file
- Triage state is recorded as a \`Status:\` line near the top of each issue file (see \`triage-labels.md\` for the role strings)
- Comments and conversation history append to the bottom of the file under a \`## Comments\` heading

## When a skill says "publish to the issue tracker"

Create a new file under \`.scratch/<feature-slug>/\` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.
`;

const TRIAGE_LABELS_CONTENT = `# Triage Labels

The five canonical role names that matt pocock's \`triage\` skill uses to label a tracked issue. A role is the string written to a \`**Status:**\` line near the top of a file under \`.scratch/<feature>/issues/\`.

| Role              | Meaning                                  |
| ----------------- | ---------------------------------------- |
| \`needs-triage\`    | Maintainer needs to evaluate this issue  |
| \`needs-info\`      | Waiting on reporter for more information |
| \`ready-for-agent\` | Fully specified, ready for an AFK agent  |
| \`ready-for-human\` | Requires human implementation            |
| \`wontfix\`         | Will not be actioned                     |

This file is a config doc for the upstream matt pocock \`triage\` skill against this repo. It is **not** DSF code. DSF's canonical state machine (\`lib/state-machine.ts\` \`TICKET_STATES\`) is a separate vocabulary, owned by the Orchestrator, and shares no contract with these triage labels.
`;

const DOMAIN_CONTENT = `# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **\`CONTEXT.md\`** at the repo root, or
- **\`CONTEXT-MAP.md\`** at the repo root if it exists: it points at one \`CONTEXT.md\` per context. Read each one relevant to the topic.
- **\`docs/adr/\`**: read ADRs that touch the area you're about to work in.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront.

## File structure

Single-context repo (this repo):

\`\`\`
/
├── CONTEXT.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
\`\`\`

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in \`CONTEXT.md\`. Don't drift to synonyms the glossary explicitly avoids.

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding.
`;

interface ScaffoldOutcome {
  kind: "scaffolded";
  filesWritten: readonly string[];
  filesSkipped: readonly string[];
}

// Detects the planted project-side shadow the harness refuses to scaffold
// over. The check is conservative: any `.opencode/agents/dsf-*.md` file or
// matching DSF-runtime skill folder trips the refusal.
function detectShadow(repoPath: string): string | null {
  const shadowedAgents = join(repoPath, ".opencode", "agents");
  if (existsSync(shadowedAgents)) {
    for (const name of DSF_RUNTIME_SKILL_NAMES) {
      const candidate = join(shadowedAgents, `dsf-${name}.md`);
      if (existsSync(candidate)) {
        return `project carries '.opencode/agents/dsf-${name}.md' which would shadow the harness's per-role agent`;
      }
    }
  }
  const shadowedSkills = join(repoPath, ".opencode", "skills");
  if (existsSync(shadowedSkills)) {
    for (const name of DSF_RUNTIME_SKILL_NAMES) {
      const candidate = join(shadowedSkills, name, "SKILL.md");
      if (existsSync(candidate)) {
        return `project carries '.opencode/skills/${name}/SKILL.md' which would shadow the harness's runtime skill`;
      }
    }
  }
  return null;
}

// Picks `AGENTS.md` or `CLAUDE.md` per the skill rules: edit the one that
// already exists; never create a new file when one of the two is present.
// When neither exists, write `AGENTS.md` (the matt-pocock default).
function pickAgentsFile(repoPath: string): "AGENTS.md" | "CLAUDE.md" {
  if (existsSync(join(repoPath, "CLAUDE.md"))) return "CLAUDE.md";
  return "AGENTS.md";
}

// Writes the agent-skills block to the chosen file. When the file exists
// already and contains an `## Agent skills` block, the block is updated
// in-place; when the file exists but has no block, the block is appended;
// when the file does not exist, it is created with the block.
function writeAgentSkillsBlock(repoPath: string, filename: "AGENTS.md" | "CLAUDE.md"): "wrote" | "skipped" {
  const filePath = join(repoPath, filename);
  const block = filename === "AGENTS.md" ? AGENTS_BLOCK : CLAUDE_BLOCK;
  if (existsSync(filePath)) {
    const existing = readFileSync(filePath, "utf8");
    if (existing.includes("## Agent skills")) {
      // Idempotent re-scaffold: the block is already present, skip.
      return "skipped";
    }
    // No block yet — append.
    writeFileSync(filePath, existing + "\n" + block, "utf8");
    return "wrote";
  }
  writeFileSync(filePath, block, "utf8");
  return "wrote";
}

function writeDoc(repoPath: string, relPath: string, content: string): "wrote" | "skipped" {
  const full = join(repoPath, relPath);
  if (existsSync(full)) {
    const existing = readFileSync(full, "utf8");
    if (existing === content) return "skipped";
    if (existing.trim() === content.trim()) return "skipped";
    // The scaffold is idempotent: a non-empty existing file is left alone.
    return "skipped";
  }
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
  return "wrote";
}

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const repoPath = args.cwd;
  const shadowReason = detectShadow(repoPath);
  if (shadowReason !== null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "SHADOWED_BY_PROJECT_OPENCODE",
      message:
        `Refusing to scaffold: ${shadowReason}. ` +
        "Remove the planted project-side files (or move them under a different " +
        "directory) and retry. The harness ships agents and skills under " +
        "<DSF_HOME>/.opencode/; the target repo must not carry duplicates.",
    });
    return 1;
  }
  try {
    const agentsFile = pickAgentsFile(repoPath);
    const agentsResult = writeAgentSkillsBlock(repoPath, agentsFile);
    const docResults = [
      writeDoc(repoPath, "docs/agents/issue-tracker.md", ISSUE_TRACKER_CONTENT),
      writeDoc(repoPath, "docs/agents/triage-labels.md", TRIAGE_LABELS_CONTENT),
      writeDoc(repoPath, "docs/agents/domain.md", DOMAIN_CONTENT),
    ];
    const written: string[] = [];
    const skipped: string[] = [];
    const pushResult = (relPath: string, result: "wrote" | "skipped"): void => {
      if (result === "wrote") written.push(relPath);
      else skipped.push(relPath);
    };
    pushResult(agentsFile, agentsResult);
    pushResult("docs/agents/issue-tracker.md", docResults[0]!);
    pushResult("docs/agents/triage-labels.md", docResults[1]!);
    pushResult("docs/agents/domain.md", docResults[2]!);
    const outcome: ScaffoldOutcome = {
      kind: "scaffolded",
      filesWritten: written,
      filesSkipped: skipped,
    };
    args.stdout.write(JSON.stringify(outcome) + "\n");
    for (const f of written) args.stdout.write(`wrote: ${f}\n`);
    for (const f of skipped) args.stdout.write(`skipped: ${f}\n`);
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "WRITE_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};