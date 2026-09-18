import {
  APPROVAL_GATE_STATES,
  HUMAN_GATE_STATES,
  QUESTION_GATE_STATES,
  listAllTickets,
  listTicketsInFeature,
  readTicketFromEntry,
  writeRefusal,
} from "../ticket-index.ts";
import type { TicketState } from "../../state-machine.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

interface PendingRow {
  readonly feature: string;
  readonly nn: string;
  readonly slug: string;
  readonly path: string;
  readonly state: TicketState;
}

async function buildRows(
  cwd: string,
  feature: string | null,
  allowed: readonly TicketState[],
): Promise<PendingRow[]> {
  const entries =
    feature !== null
      ? await listTicketsInFeature(cwd, feature)
      : await listAllTickets(cwd);
  const allowedSet = new Set<string>(allowed);
  const rows: PendingRow[] = [];
  for (const entry of entries) {
    const ticket = await readTicketFromEntry(entry);
    if (!allowedSet.has(ticket.status)) continue;
    rows.push({
      feature: entry.feature,
      nn: entry.nn,
      slug: entry.slug,
      path: entry.relativePath,
      state: ticket.status,
    });
  }
  return rows;
}

function formatHuman(rows: readonly PendingRow[]): string {
  if (rows.length === 0) return "(no pending human gates)\n";
  const lines: string[] = [];
  for (const row of rows) {
    lines.push(`${row.path}  ${row.state}`);
  }
  return lines.join("\n") + "\n";
}

function formatJson(rows: readonly PendingRow[]): string {
  return rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
}

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const approvals = args.flags["approvals"] === true;
  const questions = args.flags["questions"] === true;

  if (approvals && questions) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "PENDING_FILTER_CONFLICT",
      message: "--approvals and --questions are mutually exclusive",
    });
    return 1;
  }

  const allowed: readonly TicketState[] = approvals
    ? APPROVAL_GATE_STATES
    : questions
      ? QUESTION_GATE_STATES
      : HUMAN_GATE_STATES;

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0
      ? featureFlag
      : null;

  const formatFlag = args.flags["format"];
  const isJson = formatFlag === "json";

  try {
    const rows = await buildRows(args.cwd, feature, allowed);
    if (isJson) {
      args.stdout.write(formatJson(rows));
    } else {
      args.stdout.write(formatHuman(rows));
    }
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "PENDING_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};
