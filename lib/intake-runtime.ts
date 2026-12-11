import { readFile } from "node:fs/promises";
import {
  appendAuditEventToTicket,
  writeTicketContentAtomically,
} from "./ticket-file.ts";
import {
  intake,
  intakeRefusalEvent,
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
 * On the refusal path, the runtime carrier attempts to record a `rejection`
 * audit event in the ticket's `## Audit` section so the spec wording "Failure
 * at any sub-step produces an `intake.*` reason in `## Audit`" is satisfied.
 * The recording is best-effort: `classifyIntake` emits the recorded reasons
 * (`intake.audit_heading_missing`, `intake.already_in_flight`) only for bodies
 * it has confirmed parse as a L3SF ticket, so `appendAuditEventToTicket`
 * succeeds for them. Only `intake.not_a_l3sf_ticket` bodies (wayfinder
 * signature, or any unparseable audit-bearing body) trip the parse and are
 * silently skipped — the refusal is returned to the caller. See
 * `.scratch/l3sf-dev-tooling/issues/11-record-intake-refusals.md` for the
 * design rationale and the documented partial deviation.
 *
 * The local-markdown case is the only one wired today. Remote trackers
 * (`github`/`gitlab`/`other`) require a CLI driver that injects shellOut
 * and questionTool deps, which is out of scope for this initial wiring.
 */
export async function runProductionIntake(
  opts: ProductionIntakeOptions,
): Promise<IntakeOutcome> {
  const outcome = await intake({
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
  if (outcome.kind === "refusal") {
    try {
      await appendAuditEventToTicket(
        opts.identity,
        intakeRefusalEvent({
          kind: opts.kind,
          ticketId: opts.identity,
          sourceIdentity: opts.identity,
          reason: outcome.reason,
        }),
      );
    } catch {
      // best-effort: this throws only for intake.not_a_l3sf_ticket bodies —
      // `classifyIntake` guarantees the recorded reasons (audit_heading_missing
      // and already_in_flight) only for bodies that parse as a L3SF ticket, so
      // appendAuditEventToTicket succeeds for them. The refusal is returned to
      // the caller either way; this catch exists only to surface the partial
      // deviation rather than crash the orchestrator.
    }
  }
  return outcome;
}
