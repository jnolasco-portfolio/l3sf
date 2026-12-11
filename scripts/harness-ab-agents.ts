// The opencode arms' agent configuration, generated from L3SF's own role
// prompt.
//
// The harness A/B (`scripts/harness-ab.ts`) compares L3SF's own harness
// against opencode carrying the same protocol. For that comparison to
// measure the harness and not the editing, the opencode arms' prompts are
// GENERATED from L3SF's prompt by a script rather than hand-written.
//
// Three arms, and what each isolates:
//
//   - **A1** — L3SF's own 24 KB prompt with the tool names mapped to
//     opencode's. Isolates the prompt: is the prompt's bulk and
//     instruction density the problem?
//   - **B** — a minimal prompt: read, red-green, commit, report. The
//     baseline, and the floor.
//   - **C** — L3SF's full protocol, hand-shaped for opencode. Carries the
//     library-grounding precondition, the todo planning step, the typed
//     envelope, the audit-row write, the per-call directive and the hard
//     rules.
//
// The mapping is NOT a rename. Three of L3SF's tools have semantics
// opencode's do not, and a bare rename leaves the prompt contradicting
// itself:
//
//   - `run_command` takes an argv and has NO shell. opencode's `shell`
//     takes a command line and DOES interpret a pipe. "There is no shell"
//     would be false.
//   - `create_commit` RETURNS THE SHA. opencode's `shell` does not, so
//     "capture the SHA from the returned `sha` field" would name a field
//     that does not exist.
//   - `append_audit` writes the row through the engine's own writer.
//     opencode has no such tool, so the row is written with `edit`.
//
// Every adaptation is listed in `SEMANTIC_ADAPTATIONS` and is applied
// only to the sentence that states the renamed tool's semantics. The rest
// of L3SF's prompt is carried through byte-for-byte, so a difference in an
// arm's result is a difference in the harness and not in the editing.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** L3SF's tool name -> opencode's tool name. */
export const TOOL_NAME_MAP: ReadonlyArray<readonly [string, string]> = [
  ["read_file", "read"],
  ["search_files", "glob"],
  ["search_content", "grep"],
  ["list_files", "list"],
  ["apply_patch", "patch"],
  ["edit_file", "edit"],
  ["write_file", "write"],
  ["run_tests", "shell"],
  ["run_typecheck", "shell"],
  ["run_command", "shell"],
  ["inspect_git_diff", "shell"],
  ["git_status", "shell"],
  ["create_commit", "shell"],
  ["write_todo", "todowrite"],
  ["context7_query", "context7"],
  ["append_audit", "edit"],
];

/**
 * The sentences that state a renamed tool's semantics, and what they say
 * under opencode.
 *
 * Each pattern is matched against the prompt AFTER the tool names are
 * mapped, because the sentences name the tools.
 */
export const SEMANTIC_ADAPTATIONS: ReadonlyArray<{
  readonly find: RegExp;
  readonly replace: string;
}> = [
  {
    // `run_command` has no shell; `shell` does.
    find: /It takes a PROGRAM and its ARGUMENTS\. There is no shell[^\n]*/,
    replace:
      "`shell` takes a command line and runs it through a shell, so a pipe or a `&&` works. Give it the whole line as one argument.",
  },
  {
    // `create_commit` returns the SHA; `shell` does not.
    find: /PREFER `shell` over `run\("git", \["commit", "-m", msg\]\)`; the dedicated tool handles multi-line \/ quoted messages cleanly and avoids the shell-quoting trap\./,
    replace:
      "Use `shell` with `git commit -m` and a single-quoted message; the shell handles the quoting.",
  },
  {
    find: /Capture the SHA from the returned `sha` field — do not run `git rev-parse` after the commit\./,
    replace: "Capture the SHA from `git rev-parse HEAD` after the commit.",
  },
  {
    find: /otherwise the exact SHA from `shell`'s `sha` field/,
    replace: "otherwise the exact SHA `git rev-parse HEAD` prints",
  },
  {
    // The envelope is the final message under opencode: there is no parse
    // phase, so there is no `response_format` round-trip.
    find: /6\. \*\*Emit the envelope\.\*\*[^\n]*/,
    replace:
      "6. **Emit the envelope.** Your final message IS the envelope: one JSON object, no prose, no markdown fences, carrying the frame fields and the `implement_analysis` slot described under Envelope rules. The envelope is validated by the reader, not by you.",
  },
  {
    // `append_audit` has no opencode equivalent; the row is written by hand.
    find: /this commit's audit note goes as event rows inside the ticket's existing single `## Audit` block/,
    replace:
      "this commit's audit note goes as event rows inside the ticket's existing single `## Audit` block, written with `edit`",
  },
];

/**
 * The permission block every opencode arm carries.
 *
 * Two entries are load-bearing and were both wrong in the first version of
 * the harness:
 *
 *   - `doom_loop: allow` — opencode ships a repeated-failure detector, and
 *     it is a PERMISSION. L3SF's own `setup.ts` enables it through
 *     `OPENCODE_PERMISSION`. An arm that does not enable it measures
 *     opencode with one of its own safety features switched off.
 *   - `shell: allow` — L3SF's policy gate leaves the shell UNRESTRICTED
 *     when a ticket carries no `allowCommands` directive, and that is the
 *     default. A narrow command allowlist in the harness penalises
 *     opencode for a restriction L3SF does not impose, and the model
 *     responds by concluding the shell is unusable and giving up before it
 *     commits.
 */
export const AGENT_PERMISSION_BLOCK = `permission:
  execute: deny
  subagent: deny
  question: deny
  skill: deny
  webfetch: deny
  websearch: deny
  lsp: deny
  doom_loop: allow
  read: allow
  glob: allow
  grep: allow
  list: allow
  edit: allow
  write: allow
  patch: allow
  todowrite: allow
  # L3SF's own policy gate leaves the shell unrestricted by default.
  shell: allow
`;

/** The opencode model id the arms run against. */
export const ARM_MODEL = "lemonade-local/Ornith-1.5-35B-A3B-GGUF-Q4_K_M";

function frontmatter(description: string, tools: readonly string[]): string {
  const permission = AGENT_PERMISSION_BLOCK.replace(
    /^  (read|glob|grep|list|edit|write|patch|todowrite): allow\n/gm,
    (match, tool: string) => (tools.includes(tool) ? match : ""),
  );
  return `---
description: ${description}
mode: primary
model: ${ARM_MODEL}
steps: 40
${permission}---

`;
}

/**
 * Arm A1's agent prompt: L3SF's own role prompt with the tool names mapped.
 *
 * @param l3sfPrompt L3SF's `lib/engine/langgraph/prompts/l3sf-implement.md`.
 */
export function buildA1AgentPrompt(l3sfPrompt: string): string {
  let body = l3sfPrompt;

  // 1. The tool names. Longest-first so `edit_file` is not eaten by `edit`.
  for (const [from, to] of TOOL_NAME_MAP) {
    body = body.split(`\`${from}\``).join(`\`${to}\``);
  }

  // 1b. Several L3SF tools map onto one opencode tool, so the allowlist
  //     line would list duplicates. Dedupe it — that is an artifact of the
  //     mapping, not a property of L3SF's prompt, and the arm is meant to
  //     test the prompt, not the mapping.
  body = body.replace(/`[a-z_]+`(?:, `[a-z_]+`)*/, (list) => {
    const seen: string[] = [];
    for (const name of list.match(/`[a-z_]+`/g) ?? []) {
      if (!seen.includes(name)) seen.push(name);
    }
    return seen.join(", ");
  });

  // 2. The sentences that state a renamed tool's semantics.
  for (const { find, replace } of SEMANTIC_ADAPTATIONS) {
    body = body.replace(find, replace);
  }

  // 3. The per-call directive's tool steps, named the way the role will
  //    actually call them.
  body = body.replace(/\b`run_tests`\b/g, "`shell` (`npm test`)");
  body = body.replace(/\b`run_typecheck`\b/g, "`shell` (`npm run typecheck`)");

  return (
    frontmatter(
      "Arm A1 — L3SF's own implement role prompt, tool names mapped to opencode's",
      ["read", "glob", "grep", "list", "edit", "write", "patch", "todowrite"],
    ) + body
  );
}

/** Arm B's agent prompt: the minimal protocol. */
export function buildMinimalAgentPrompt(): string {
  return (
    frontmatter(
      "Arm B — the minimal implement protocol",
      ["read", "glob", "grep", "list", "edit"],
    ) + `You are implementing one ticket in a small TypeScript repository.

The ticket is in the prompt. Do the smallest honest change that satisfies
it, and land exactly ONE commit carrying the change and its test.

Your tools are \`read\`, \`glob\`, \`grep\`, \`list\`, \`edit\` and \`shell\`. There are no
others. \`shell\` runs a command line; give it the whole line as one argument.

The procedure, in order:

1. Read the ticket and the files it names.
2. Write the failing test the ticket asks for, and run it. It must fail.
3. Make the smallest change that makes it pass.
4. Run the repository's test command again. It must pass.
5. Stage the files you changed and commit them, with a Conventional Commits
   message naming the ticket. Exactly one commit.
6. Report, in plain prose: what you changed, the commit SHA, and the test
   command's output.

Do not guess a commit SHA. Read it from git after the commit.
`
  );
}

/**
 * Arm C's agent prompt: L3SF's full protocol, hand-shaped for opencode.
 *
 * The text is L3SF's protocol with the tool names mapped and the three
 * semantic adaptations applied, so the arm carries the same obligations as
 * arm A1 without carrying L3SF's 24 KB of bulk.
 */
export function buildProtocolAgentPrompt(l3sfPrompt: string): string {
  let body = l3sfPrompt;

  for (const [from, to] of TOOL_NAME_MAP) {
    body = body.split(`\`${from}\``).join(`\`${to}\``);
  }
  body = body.replace(/`[a-z_]+`(?:, `[a-z_]+`)*/, (list) => {
    const seen: string[] = [];
    for (const name of list.match(/`[a-z_]+`/g) ?? []) {
      if (!seen.includes(name)) seen.push(name);
    }
    return seen.join(", ");
  });
  for (const { find, replace } of SEMANTIC_ADAPTATIONS) {
    body = body.replace(find, replace);
  }
  body = body.replace(/\b`run_tests`\b/g, "`shell` (`npm test`)");
  body = body.replace(/\b`run_typecheck`\b/g, "`shell` (`npm run typecheck`)");

  // The 24 KB of L3SF's prompt carries obligations that the guards in L3SF's
  // own engine already enforce. The protocol arm keeps the obligations and
  // drops the bulk, so the arm measures the protocol's obligations rather
  // than L3SF's prose about them.
  return (
    frontmatter(
      "Arm C — L3SF's full implement protocol, shaped for opencode",
      ["read", "glob", "grep", "list", "edit", "write", "patch", "todowrite"],
    ) + body
  );
}

/**
 * The agents the harness installs into the target, by arm.
 *
 * The NAME is what opencode's `--agent` takes, and it is the file's stem
 * without the extension. Passing the filename fails with "Agent not
 * found".
 */
export const AGENT_FILES: Readonly<
  Record<string, { readonly file: string; readonly name: string }>
> = {
  "opencode": { file: "l3sf-implement.md", name: "l3sf-implement" },
  "opencode-protocol": {
    file: "l3sf-implement-protocol.md",
    name: "l3sf-implement-protocol",
  },
  "opencode-a1": { file: "l3sf-implement-a1.md", name: "l3sf-implement-a1" },
};

/** Reads L3SF's own implement role prompt from the repository. */
export function readL3sfImplementPrompt(repoRoot: string): string {
  return readFileSync(
    join(repoRoot, "lib", "engine", "langgraph", "prompts", "l3sf-implement.md"),
    "utf8",
  );
}
