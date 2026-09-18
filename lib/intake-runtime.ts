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
 * The recording is best-effort: when the body lacks a parseable `## Audit`
 * heading (`intake.audit_heading_missing`, `intake.not_a_dsf_ticket`), the
 * write is silently skipped and the refusal is returned to the caller. See
 * `.scratch/dsf-dev-tooling/issues/11-record-intake-refusals.md` for the
 * design rationale and the known partial-deviation follow-up.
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
      // best-effort: body lacks parseable ## Audit (intake.audit_heading_missing
      // or intake.not_a_dsf_ticket). The refusal is returned to the caller
      // either way; this catch exists only to surface the partial deviation
      // rather than crash the orchestrator.
    }
  }
  return outcome;
}
