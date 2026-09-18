import {
  listAllTickets,
  listTicketsInFeature,
  readTicketFromEntry,
  writeRefusal,
} from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

interface TicketsRow {
  readonly feature: string;
  readonly nn: string;
  readonly slug: string;
  readonly path: string;
  readonly status: string;
}

async function buildRows(
  cwd: string,
  feature: string | null,
): Promise<TicketsRow[]> {
  const entries =
    feature !== null
      ? await listTicketsInFeature(cwd, feature)
      : await listAllTickets(cwd);
  const rows: TicketsRow[] = [];
  for (const entry of entries) {
    const ticket = await readTicketFromEntry(entry);
    rows.push({
      feature: entry.feature,
      nn: entry.nn,
      slug: entry.slug,
      path: entry.relativePath,
      status: ticket.status,
    });
  }
  return rows;
}

function formatHuman(rows: readonly TicketsRow[]): string {
  if (rows.length === 0) return "(no tickets)\n";
  const lines: string[] = [];
  for (const row of rows) {
    lines.push(`${row.path}  ${row.status}`);
  }
  return lines.join("\n") + "\n";
}

function formatJson(rows: readonly TicketsRow[]): string {
  return rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
}

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0
      ? featureFlag
      : null;

  const formatFlag = args.flags["format"];
  const isJson = formatFlag === "json";

  try {
    const rows = await buildRows(args.cwd, feature);
    if (isJson) {
      args.stdout.write(formatJson(rows));
    } else {
      args.stdout.write(formatHuman(rows));
    }
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKETS_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};
