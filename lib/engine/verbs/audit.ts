import { readFile } from "node:fs/promises";
import {
  findTicketByNN,
  writeRefusal,
} from "../ticket-index.ts";
import type { AuditEvent } from "../../audit-log.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const nn = args.positional[0];
  if (nn === undefined || nn === "") {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_NOT_SPECIFIED",
      message: "usage: l3sf audit <NN> [--feature=<slug>] [--event-type=<type>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0
      ? featureFlag
      : null;

  const eventTypeFlag = args.flags["event-type"];
  const eventType =
    typeof eventTypeFlag === "string" && eventTypeFlag.length > 0
      ? eventTypeFlag
      : null;

  try {
    const result = await findTicketByNN(args.cwd, nn, feature);
    if (result.kind === "missing") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_NOT_FOUND",
        message:
          feature !== null
            ? `no ticket '${nn}' in .scratch/${feature}/issues/`
            : `no ticket '${nn}' in any feature`,
      });
      return 1;
    }
    if (result.kind === "ambiguous") {
      const features = result.matches.map((m) => m.feature).join(", ");
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "AMBIGUOUS_TICKET",
        message: `ticket '${nn}' exists in multiple features (${features}); pass --feature=<slug> to disambiguate`,
      });
      return 1;
    }

    const content = await readFile(result.entry.absolutePath, "utf8");
    const auditSection = extractAuditSection(content);
    const lines = auditSection.split(/\r?\n/);
    const events: AuditEvent[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      const parsed = JSON.parse(trimmed) as AuditEvent;
      if (eventType === null || parsed.event_type === eventType) {
        events.push(parsed);
      }
    }
    if (events.length > 0) {
      args.stdout.write(events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    }
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "AUDIT_READ_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};

function extractAuditSection(content: string): string {
  const match = /^##\s+Audit\s*$/m.exec(content);
  if (match === null || match.index === undefined) return "";
  return content.slice(match.index + match[0].length);
}
