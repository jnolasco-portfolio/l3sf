import { ensureGitToplevel, resolveGitToplevel } from "../git-toplevel.ts";
import { handle as statusHandle } from "./verbs/status.ts";
import { handle as pendingHandle } from "./verbs/pending.ts";
import { handle as ticketsHandle } from "./verbs/tickets.ts";
import { handle as ticketHandle } from "./verbs/ticket.ts";
import { handle as auditHandle } from "./verbs/audit.ts";
import { handle as routeHandle } from "./verbs/route.ts";
import { handle as dispatchHandle } from "./verbs/dispatch.ts";
import { handle as answerGateHandle } from "./verbs/answer-gate.ts";
import { handle as resumeHandle } from "./verbs/resume.ts";
import { handle as tickHandle } from "./verbs/tick.ts";
import { handle as driveHandle } from "./verbs/drive.ts";
import { handle as intakeHandle } from "./verbs/intake.ts";
import { handle as bootCheckHandle } from "./verbs/boot-check.ts";
import { handle as tuiHandle } from "./verbs/tui.ts";
import { handle as runHandle } from "./verbs/run.ts";
import { handle as setupHandle } from "./verbs/setup.ts";
import { handle as policyHandle } from "./verbs/policy.ts";

export type VerbHandler = (args: VerbArgs) => Promise<number>;

export interface VerbArgs {
  positional: readonly string[];
  flags: Readonly<Record<string, string | boolean>>;
  cwd: string;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
}

export interface VerbRegistration {
  readonly name: string;
  readonly description: string;
  readonly handle: VerbHandler;
}

const REGISTRY: ReadonlyMap<string, VerbRegistration> = new Map<
  string,
  VerbRegistration
>([
  [
    "status",
    {
      name: "status",
      description: "List every ticket under .scratch/<feature>/ with its current Status and last audit timestamp",
      handle: statusHandle,
    },
  ],
  [
    "pending",
    {
      name: "pending",
      description: "List tickets at human-gate states (--approvals filters to approval gates, --questions filters to awaiting-human-decision)",
      handle: pendingHandle,
    },
  ],
  [
    "tickets",
    {
      name: "tickets",
      description: "List every ticket with its path, slug, and current Status",
      handle: ticketsHandle,
    },
  ],
  [
    "ticket",
    {
      name: "ticket",
      description: "Print the full body of a single ticket file",
      handle: ticketHandle,
    },
  ],
  [
    "audit",
    {
      name: "audit",
      description: "Print the ## Audit history of a ticket as line-delimited JSON",
      handle: auditHandle,
    },
  ],
  [
    "route",
    {
      name: "route",
      description:
        "Print the active model route — the model, the endpoint, and the serving recipe — so a sweep report can name what it ran against",
      handle: routeHandle,
    },
  ],
  [
    "dispatch",
    {
      name: "dispatch",
      description: "Dispatch one Sub-agent (triage in this ticket) against a ticket under its flock; transitions are recorded in ## Audit",
      handle: dispatchHandle,
    },
  ],
  [
    "answer-gate",
    {
      name: "answer-gate",
      description: "Record a human-gate decision on a ticket and resume the workflow (T08–T10, T24–T27); the GH-path runtime posts an audit-anchor Issue comment when docs/agents/issue-tracker.md declares '# Issue tracker: GitHub' and --gh-repo is supplied",
      handle: answerGateHandle,
    },
  ],
  [
    "resume",
    {
      name: "resume",
      description: "Inspect a ticket's current state, route to the pending Sub-agent dispatch or human-gate answer, and resume the workflow",
      handle: resumeHandle,
    },
  ],
  [
    "tick",
    {
      name: "tick",
      description: "Single-ticket advance (F1): dispatch the resolved Sub-agent once, or report / skip a human-gate state, or refuse a terminal / needs-info / wontfix state. Cron-friendly: one ticket, one verb, no bash wrapper",
      handle: tickHandle,
    },
  ],
  [
    "drive",
    {
      name: "drive",
      description: "Loop-mode single-ticket advance (F2 + F3): drive a ticket through Sub-agent dispatches until the named --until state, a human-gate state, the budget runs out, or a dispatch fails. Cron-friendly: advances a single ticket as far as the named state, stops at gates",
      handle: driveHandle,
    },
  ],
  [
    "intake",
    {
      name: "intake",
      description: "Adopt a new ticket via the intake pipeline (ADR-0006) and dispatch the Triage worker; results are recorded in ## Audit",
      handle: intakeHandle,
    },
  ],
  [
    "boot-check",
    {
      name: "boot-check",
      description: "Run the L3SF boot check (scaffold + tracker config)",
      handle: bootCheckHandle,
    },
  ],
  [
    "tui",
    {
      name: "tui",
      description: "Launch opencode's interactive TUI in the target repo with the harness env exported",
      handle: tuiHandle,
    },
  ],
  [
    "run",
    {
      name: "run",
      description: "Intake a one-shot prompt and drive the workflow through the first human gate",
      handle: runHandle,
    },
  ],
  [
    "setup",
    {
      name: "setup",
      description: "Launch opencode tui for the setup-matt-pocock-skills interview, or write the per-target docs surface non-interactively",
      handle: setupHandle,
    },
  ],
  [
    "policy",
    {
      name: "policy",
      description:
        "Per-ticket Policy: bulk writer (ADR-0025). " +
        "l3sf policy show | apply | remove. Scope is one repo; the directive matches by feature/status; refuses to overwrite an existing Policy: without --force.",
      handle: policyHandle,
    },
  ],
]);

export function listVerbs(): readonly VerbRegistration[] {
  return Array.from(REGISTRY.values());
}

export function getVerb(name: string): VerbRegistration | null {
  return REGISTRY.get(name) ?? null;
}

export interface ParsedArgv {
  positional: string[];
  flags: Record<string, string | boolean>;
  help: boolean;
}

export function parseArgv(argv: readonly string[]): ParsedArgv {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let help = false;
  for (const token of argv) {
    if (token === "--help" || token === "-h") {
      help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq > 0) {
        const key = token.slice(2, eq);
        const value = token.slice(eq + 1);
        flags[key] = value;
      } else {
        flags[token.slice(2)] = true;
      }
      continue;
    }
    positional.push(token);
  }
  return { positional, flags, help };
}

export function formatHelp(
  registry: readonly VerbRegistration[] = listVerbs(),
): string {
  const lines: string[] = [
    "l3sf — Local LLM Software Factory CLI",
    "",
    "Usage: l3sf <verb> [args] [flags]",
    "",
    "Verbs:",
  ];
  for (const verb of registry) {
    lines.push(`  ${verb.name.padEnd(12)} ${verb.description}`);
  }
  lines.push("");
  lines.push("Flags:");
  lines.push("  --help, -h       Show this help text");
  lines.push("  --format=json    Emit structured JSON output (verb-dependent)");
  lines.push("  --feature=<slug> Restrict to one feature directory");
  lines.push("  --repo=<path>    Target repo path (default: git-toplevel of cwd; --cwd is an alias)");
  return lines.join("\n");
}

export interface RouteOptions {
  cwd?: string;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
}

// Resolves the verb's effective target repo path (T08). The resolution order
// is:
//
//   1. `--repo=<path>`  — harness flow's primary flag. The path is
//      resolved to the worktree toplevel (so `.scratch/` lives at the
//      toplevel, even when the user passes a subdirectory).
//   2. `--cwd=<path>`   — legacy alias. Used as-is (no git-toplevel
//      resolution) for backward compatibility with the v0 acceptance suite
//      and any external scripts that already pass `--cwd=`. This is the
//      seam that lets the harness flow ship without rewriting every test
//      fixture; production callers should switch to `--repo=` over time.
//   3. `options.cwd` / `process.cwd()`  — implicit default. Resolved to
//      the git-toplevel; when not inside a git worktree, the router
//      refuses with `not_in_git_repo` (T08).
//
// The `setup` verb is exempt from the non-git refusal: it bootstraps by
// calling `git init` so users can start from an empty directory. All other
// verbs still refuse with `not_in_git_repo`.
function resolveRepoPath(
  flags: Readonly<Record<string, string | boolean>>,
  optionsCwd: string | undefined,
  stderr: NodeJS.WritableStream,
  verbName: string,
): { repo: string; refused: false } | { repo: null; refused: true } {
  const repoFlag = flags["repo"];
  const cwdFlag = flags["cwd"];
  if (typeof repoFlag === "string" && repoFlag.length > 0) {
    // The harness flow's primary flag: resolve to git-toplevel of the path
    // so `.scratch/` lives at the worktree toplevel. Non-git worktrees
    // refuse with `not_in_git_repo` (except `setup`, which bootstraps).
    const resolver =
      verbName === "setup" ? ensureGitToplevel : resolveGitToplevel;
    const toplevel = resolver(repoFlag);
    if (toplevel === null) {
      const msg =
        verbName === "setup"
          ? `Refusing to run: '${repoFlag}' is not a valid directory. ` +
            "Pass an existing directory path and retry."
          : `Refusing to run: '${repoFlag}' is not inside a git repository. ` +
            "L3SF requires a git-managed target so the workflow can be reviewed " +
            "through normal git tooling. Initialize a git repo (e.g. 'git init'), " +
            "commit the target, and retry.";
      stderr.write(
        JSON.stringify({ kind: "refused", refusalCode: "not_in_git_repo", message: msg }) +
          "\n",
      );
      return { repo: null, refused: true };
    }
    return { repo: toplevel, refused: false };
  }
  if (typeof cwdFlag === "string" && cwdFlag.length > 0) {
    // Legacy alias: use the path verbatim. Backward compatibility for
    // fixtures and external scripts that pass `--cwd=<path>`. Production
    // callers should switch to `--repo=<path>` to get the git-toplevel
    // resolution + non-git-repo refusal.
    return { repo: cwdFlag, refused: false };
  }
  // Implicit default: resolve process.cwd() (or options.cwd override) to
  // git-toplevel; non-git worktrees refuse.
  const rawRepo =
    typeof optionsCwd === "string" && optionsCwd.length > 0
      ? optionsCwd
      : process.cwd();
  const resolver =
    verbName === "setup" ? ensureGitToplevel : resolveGitToplevel;
  const toplevel = resolver(rawRepo);
  if (toplevel === null) {
    const msg =
      verbName === "setup"
        ? `Refusing to run: '${rawRepo}' is not a valid directory. ` +
          "Pass an existing directory path and retry."
        : `Refusing to run: '${rawRepo}' is not inside a git repository. ` +
          "L3SF requires a git-managed target so the workflow can be reviewed " +
          "through normal git tooling. Initialize a git repo (e.g. 'git init'), " +
          "commit the target, and retry.";
    stderr.write(
      JSON.stringify({
        kind: "refused",
        refusalCode: "not_in_git_repo",
        message: msg,
      }) +
        "\n",
    );
    return { repo: null, refused: true };
  }
  return { repo: toplevel, refused: false };
}

export async function route(
  argv: readonly string[],
  options: RouteOptions = {},
): Promise<number> {
  const parsed = parseArgv(argv);
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  if (parsed.help) {
    stdout.write(formatHelp() + "\n");
    return 0;
  }

  const verbName = parsed.positional[0];
  if (verbName === undefined || verbName === "") {
    stderr.write(
      JSON.stringify({
        kind: "refused",
        refusalCode: "VERB_NOT_FOUND",
        message: "no verb supplied; pass one of: " +
          listVerbs().map((v) => v.name).join(", "),
      }) + "\n",
    );
    return 1;
  }

  const registration = getVerb(verbName);
  if (registration === null) {
    stderr.write(
      JSON.stringify({
        kind: "refused",
        refusalCode: "VERB_NOT_FOUND",
        message: `unknown verb '${verbName}'; pass one of: ` +
          listVerbs().map((v) => v.name).join(", "),
      }) + "\n",
    );
    return 2;
  }

  const resolved = resolveRepoPath(parsed.flags, options.cwd, stderr, verbName);
  if (resolved.refused) {
    return 1;
  }

  const verbArgs: VerbArgs = {
    positional: parsed.positional.slice(1),
    flags: parsed.flags,
    cwd: resolved.repo,
    stdout,
    stderr,
  };

  return await registration.handle(verbArgs);
}
