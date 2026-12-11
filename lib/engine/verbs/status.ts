import {
  listAllTickets,
  listTicketsInFeature,
  readTicketFromEntry,
  writeRefusal,
  type TicketFileEntry,
} from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

interface StatusRow {
  readonly feature: string;
  readonly nn: string;
  readonly slug: string;
  readonly path: string;
  readonly status: string;
  readonly lastAuditTimestamp: string;
}

async function buildRows(
  cwd: string,
  feature: string | null,
): Promise<StatusRow[]> {
  const entries: TicketFileEntry[] =
    feature !== null
      ? await listTicketsInFeature(cwd, feature)
      : await listAllTickets(cwd);
  const rows: StatusRow[] = [];
  for (const entry of entries) {
    const ticket = await readTicketFromEntry(entry);
    const last = ticket.auditEvents[ticket.auditEvents.length - 1];
    rows.push({
      feature: entry.feature,
      nn: entry.nn,
      slug: entry.slug,
      path: entry.relativePath,
      status: ticket.status,
      lastAuditTimestamp: last?.timestamp ?? "",
    });
  }
  return rows;
}

function formatHuman(rows: readonly StatusRow[]): string {
  if (rows.length === 0) return "(no tickets)";
  const lines: string[] = [];
  for (const row of rows) {
    const status = row.status.padEnd(24);
    lines.push(`${row.path}  ${status} ${row.lastAuditTimestamp}`);
  }
  return lines.join("\n") + "\n";
}

function formatJson(rows: readonly StatusRow[]): string {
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

  // QA r3 F4: a positional NN narrows the listing to a single ticket.
  // `l3sf status 08` used to list every ticket, the CLI implied a filter it
  // did not apply. When the NN matches multiple features, refuse with the
  // same `AMBIGUOUS_TICKET` code the other read verbs use; when it matches
  // none, refuse with `TICKET_NOT_FOUND`.
  const positional = args.positional[0];
  const nnFilter =
    typeof positional === "string" && positional.length > 0 ? positional : null;

  try {
    let rows = await buildRows(args.cwd, feature);
    if (nnFilter !== null) {
      const matches = rows.filter((r) => r.nn === nnFilter);
      if (matches.length === 0) {
        writeRefusal(args.stderr, {
          kind: "refused",
          refusalCode: "TICKET_NOT_FOUND",
          message:
            feature !== null
              ? `no ticket '${nnFilter}' in .scratch/${feature}/issues/`
              : `no ticket '${nnFilter}' in any feature`,
        });
        return 1;
      }
      if (matches.length > 1) {
        const features = matches.map((m) => m.feature).join(", ");
        writeRefusal(args.stderr, {
          kind: "refused",
          refusalCode: "AMBIGUOUS_TICKET",
          message: `ticket '${nnFilter}' exists in multiple features (${features}); pass --feature=<slug> to disambiguate`,
        });
        return 1;
      }
      rows = matches;
    }
    if (isJson) {
      args.stdout.write(formatJson(rows));
    } else {
      args.stdout.write(formatHuman(rows));
    }
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "STATUS_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};
