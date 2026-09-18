import { readFile } from "node:fs/promises";
import {
  appendAuditEventToTicket,
  writeTicketContentAtomically,
} from "./ticket-file.ts";
import {
  intake,
  type IntakeDependencies,
  type IntakeOptions,
  type IntakeOutcome,
} from "./orchestrator-intake.ts";

export type ProductionIntakeOptions = Omit<
  IntakeOptions,
  keyof IntakeDependencies
>;

/**
 * Production runtime wiring for the orchestrator's intake procedure.
 * Builds the deps (readFile → node:fs/promises, writeMirror →
 * writeTicketContentAtomically, appendAudit → appendAuditEventToTicket)
 * and delegates to the pure composition in `lib/orchestrator-intake.ts`.
 *
 * The local-markdown case is the only one wired today. Remote trackers
 * (`github`/`gitlab`/`other`) require a CLI driver that injects shellOut
 * and questionTool deps, which is out of scope for this initial wiring.
 */
export async function runProductionIntake(
  opts: ProductionIntakeOptions,
): Promise<IntakeOutcome> {
  return intake({
    ...opts,
    fetch: async () => {
      const body = await readFile(opts.identity, "utf8");
      return { body, sourceIdentity: opts.identity };
    },
    writeMirror: async (path, content) => {
      await writeTicketContentAtomically(path, content);
    },
    appendAudit: async (path, event) => {
      await appendAuditEventToTicket(path, event);
    },
  });
}
