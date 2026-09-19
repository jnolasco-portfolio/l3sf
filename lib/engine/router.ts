import { handle as statusHandle } from "./verbs/status.ts";
import { handle as pendingHandle } from "./verbs/pending.ts";
import { handle as ticketsHandle } from "./verbs/tickets.ts";
import { handle as ticketHandle } from "./verbs/ticket.ts";
import { handle as auditHandle } from "./verbs/audit.ts";
import { handle as dispatchHandle } from "./verbs/dispatch.ts";
import { handle as answerGateHandle } from "./verbs/answer-gate.ts";
import { handle as resumeHandle } from "./verbs/resume.ts";
import { handle as intakeHandle } from "./verbs/intake.ts";
import { handle as bootCheckHandle } from "./verbs/boot-check.ts";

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
      description: "Record a human-gate decision on a ticket and resume the workflow (T08–T10, T24–T27); transitions are recorded in ## Audit",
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
      description: "Run the DSF boot check (scaffold + tracker config + self-hosting)",
      handle: bootCheckHandle,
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
    "dsf — Dark Software Factory CLI",
    "",
    "Usage: dsf <verb> [args] [flags]",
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
  lines.push("  --cwd=<path>     Override the working directory (default: process.cwd())");
  return lines.join("\n");
}

export interface RouteOptions {
  cwd?: string;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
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

  const cwdFlag = parsed.flags["cwd"];
  const cwd =
    typeof cwdFlag === "string" && cwdFlag.length > 0
      ? cwdFlag
      : options.cwd ?? process.cwd();

  const verbArgs: VerbArgs = {
    positional: parsed.positional.slice(1),
    flags: parsed.flags,
    cwd,
    stdout,
    stderr,
  };

  return await registration.handle(verbArgs);
}
