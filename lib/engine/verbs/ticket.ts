import { readFile } from "node:fs/promises";
import {
  findTicketByNN,
  writeRefusal,
} from "../ticket-index.ts";
import { parseTicketContent } from "../../ticket-file.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const nn = args.positional[0];
  if (nn === undefined || nn === "") {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_NOT_SPECIFIED",
      message: "usage: l3sf ticket <NN> [--feature=<slug>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0
      ? featureFlag
      : null;

  // QA r3 F1: match the read-verb parity other verbs (status, tickets,
  // policy) ship today. `l3sf ticket` always wrote markdown; both `--format=json`
  // and `--json=true` now emit the parsed ticket as JSON so consumers can
  // join on `status`, `auditEvents`, and `body` without re-parsing.
  const formatFlag = args.flags["format"];
  const jsonFlag = args.flags["json"];
  const isJson =
    formatFlag === "json" ||
    (typeof jsonFlag === "string" && jsonFlag !== "false");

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

    if (isJson) {
      const content = await readFile(result.entry.absolutePath, "utf8");
      const parsed = parseTicketContent(result.entry.absolutePath, content);
      args.stdout.write(JSON.stringify(parsed, null, 2) + "\n");
      return 0;
    }

    const content = await readFile(result.entry.absolutePath, "utf8");
    args.stdout.write(content);
    if (!content.endsWith("\n")) args.stdout.write("\n");
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_READ_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};
