// `dsf dispatch <NN>` — run one Sub-agent dispatch through the dispatch
// primitive and apply the result via the 13-step decision procedure. After
// ticket 03 this verb is **Triage only** — the first end-to-end LLM-in-the-
// loop slice (CLI → Verb → Engine → State-machine). The other roles land as
// their tickets ship (refine + the human gates in ticket 04, etc.).
//
// Failure modes (mirrored from `lib/engine/dispatch.ts:DispatchError`):
//   - DISPATCH_FAILED         — the dispatch primitive raised a `DispatchError`
//                               (binary missing, spawn failed, timeout, envelope
//                               extraction/validation); the rejection audit
//                               event is appended under the per-ticket `flock`
//                               and the verb exits 1.
//   - DISPATCH_REJECTED       — the dispatch returned a typed envelope but
//                               the 13-step procedure refused the proposed
//                               transition; the rejection audit event is
//                               appended under the per-ticket `flock` and the
//                               verb exits 1.
//   - TICKET_NOT_DISPATCHABLE — the ticket is in a state with no dispatchable
//                               role in this ticket (only `needs-triage`
//                               dispatches in ticket 03).
//   - TRANSITION_APPLIED — the 13-step procedure accepted the proposed
//                               transition; the ticket file is rewritten with
//                               the new status and the appended transition
//                               audit event under the per-ticket `flock`. The
//                               verb exits 0.
import { readFile } from "node:fs/promises";

import { decide, type DecisionActor } from "../../orchestrator-decide.ts";
import type { AuditEvent } from "../../audit-log.ts";
import {
  appendAuditEventToTicketLocked,
  parseTicketContent,
  withTicketLock,
  writeTicketAtomically,
  type ParsedTicket,
} from "../../ticket-file.ts";
import { roleForState } from "../../state-machine.ts";
import { runAgent, DispatchError } from "../dispatch.ts";
import type { Envelope } from "../envelope.ts";
import {
  findTicketByNN,
  writeRefusal,
} from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

const ACTOR: DecisionActor = {
  actorType: "agent",
  actorId: "dsf-triage",
};

type DecisionOutcome =
  | {
      kind: "applied";
      exitCode: 0;
      transitionId: string;
      fromState: string;
      toState: string;
      event: AuditEvent;
    }
  | {
      kind: "refused";
      exitCode: 1;
      refusalCode: string;
      message: string;
    };

// Builds a fresh per-call event-id generator so each dispatch run produces
// a stable sequence (`evt-dispatch-0001`, `evt-dispatch-0002`, ...) without
// holding module-scope state. The verb's caller never sees the IDs (the
// dispatch is single-event per run today), but keeping the seam lets the
// audit-log wiring stay consistent when future verbs need multiple events.
// Exported so the `intake` verb (ticket 04) can dispatch the Triage worker
// against the freshly-written mirror without a second `findTicketByNN` lookup.
export function makeEventIdGenerator(): () => string {
  let counter = 0;
  return () => `evt-dispatch-${(counter += 1).toString().padStart(4, "0")}`;
}

async function readTicketFromDisk(filePath: string): Promise<ParsedTicket> {
  const content = await readFile(filePath, "utf8");
  return parseTicketContent(filePath, content);
}

// Renders the per-ticket context block the dispatch primitive passes to the
// worker as `promptArgs`. The shape matches what `agents/dsf-triage.md` reads
// (`ticket_path`, `feature_slug`, current state) plus an audit tail so the
// worker sees the recent transitions in addition to its own procedure body.
export function renderPromptArgs(args: {
  ticket: ParsedTicket;
  feature: string;
}): string {
  const lines: string[] = [
    "## Context (rendered by dsf dispatch)",
    "",
    `- ticket_path: ${args.ticket.filePath}`,
    `- feature_slug: ${args.feature}`,
    `- current_state: ${args.ticket.status}`,
    "",
    "## Audit tail (most recent first)",
    "",
  ];
  if (args.ticket.auditEvents.length === 0) {
    lines.push("(no prior audit events)");
  } else {
    for (const event of [...args.ticket.auditEvents].reverse()) {
      lines.push(
        `- ${event.event_type} ${event.transition_id || "(no-id)"} ` +
          `${event.from_state} -> ${event.to_state} ` +
          `at ${event.timestamp} (${event.reason.slice(0, 120)})`,
      );
    }
  }
  return lines.join("\n");
}

// Runs one dispatch under the per-ticket `flock`. The lock covers both the
// read of the current state and the write that applies the decision so
// concurrent dispatches against the same ticket serialize (ADR-0003).
// Because the verb holds the lock for the entire dispatch lifecycle, the
// rejection path uses `appendAuditEventToTicketLocked` (the canonical
// validator + atomic-write seam) instead of `appendAuditEventToTicket`,
// which would re-acquire the same lock and deadlock against itself.
//
// `cwd` is passed through so the worker's subprocess is rooted at the
// ticket's repo, not at wherever the `dsf` CLI was invoked from. The role
// prompt lookup is handled inside `lib/engine/dispatch.ts` via a package-
// root walk so it stays correct regardless of the worker's cwd.
export async function dispatchUnderLock(args: {
  ticketPath: string;
  feature: string;
  cwd: string;
  generateEventId: () => string;
}): Promise<DecisionOutcome> {
  return await withTicketLock(args.ticketPath, async () => {
    const ticket = await readTicketFromDisk(args.ticketPath);
    const role = roleForState(ticket.status);
    if (role === null) {
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "TICKET_NOT_DISPATCHABLE",
        message:
          `dispatch is not implemented for state '${ticket.status}' in this ticket; ` +
          "ticket 03 covers triage only — the next-role lookup will land as later " +
          "tickets ship",
      };
    }

    const promptArgs = renderPromptArgs({ ticket, feature: args.feature });
    const timestamp = new Date().toISOString();

    let envelope: Envelope;
    try {
      envelope = await runAgent({
        role,
        promptArgs,
        cwd: args.cwd,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const dispatchCode =
        err instanceof DispatchError ? err.code : "DISPATCH_FAILED";
      const event: AuditEvent = {
        event_id: args.generateEventId(),
        ticket_id: ticket.filePath,
        event_type: "rejection",
        transition_id: "",
        from_state: ticket.status,
        to_state: ticket.status,
        actor_type: ACTOR.actorType,
        actor_id: ACTOR.actorId,
        operation_id: "dispatch-failed",
        reason: `dispatch(${role}): ${dispatchCode} — ${reason}`,
        evidence_refs: [],
        timestamp,
      };
      await appendAuditEventToTicketLocked(args.ticketPath, event);
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "DISPATCH_FAILED",
        message: `dispatch failed: ${dispatchCode} — ${reason}`,
      };
    }

    const decision = decide({
      envelope,
      ticket,
      actor: ACTOR,
      timestamp,
      generateEventId: args.generateEventId,
    });

    if (decision.kind === "rejection") {
      await appendAuditEventToTicketLocked(
        args.ticketPath,
        decision.auditEvent,
      );
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "DISPATCH_REJECTED",
        message: decision.auditEvent.reason,
      };
    }

    await writeTicketAtomically(args.ticketPath, decision.newDraft);
    return {
      kind: "applied",
      exitCode: 0,
      transitionId: decision.transitionId,
      fromState: decision.fromState,
      toState: decision.toState,
      event: decision.auditEvent,
    };
  });
}

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const nn = args.positional[0];
  if (nn === undefined || nn === "") {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_NOT_SPECIFIED",
      message: "usage: dsf dispatch <NN> [--feature=<slug>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0
      ? featureFlag
      : null;

  try {
    const lookup = await findTicketByNN(args.cwd, nn, feature);
    if (lookup.kind === "missing") {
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
    if (lookup.kind === "ambiguous") {
      const features = lookup.matches.map((m) => m.feature).join(", ");
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "AMBIGUOUS_TICKET",
        message: `ticket '${nn}' exists in multiple features (${features}); pass --feature=<slug> to disambiguate`,
      });
      return 1;
    }

    const outcome = await dispatchUnderLock({
      ticketPath: lookup.entry.absolutePath,
      feature: lookup.entry.feature,
      cwd: args.cwd,
      generateEventId: makeEventIdGenerator(),
    });

    if (outcome.kind === "applied") {
      args.stdout.write(
        JSON.stringify({
          kind: "transition",
          transition_id: outcome.transitionId,
          from_state: outcome.fromState,
          to_state: outcome.toState,
          event_id: outcome.event.event_id,
        }) + "\n",
      );
      return 0;
    }

    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: outcome.refusalCode,
      message: outcome.message,
    });
    return 1;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "DISPATCH_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};