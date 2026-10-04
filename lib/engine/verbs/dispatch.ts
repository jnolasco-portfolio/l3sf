// `dsf dispatch <NN>` — run one Sub-agent dispatch through the dispatch
// primitive and apply the result via the 13-step decision procedure. After
// ticket 05 the verb dispatches every Sub-agent role the engine knows —
// triage, refine, implement, ci, review, verify, merge (the human gates and
// `needs-info`/`wontfix` are handled by other verbs) — resolving the role
// from the ticket's current state via `roleForState`.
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
//                               role (a human-gate state, a terminal state, or
//                               `needs-info`/`wontfix`).
//   - TRANSITION_APPLIED — the 13-step procedure accepted the proposed
//                               transition; the ticket file is rewritten with
//                               the new status and the appended transition
//                               audit event under the per-ticket `flock`. The
//                               verb exits 0.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { access } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, basename, resolve } from "node:path";

import { decide, type DecisionActor } from "../../orchestrator-decide.ts";
import type { AuditEvent } from "../../audit-log.ts";
import {
  appendAuditEventToTicketLocked,
  computeAcceptanceChecklistUpdate,
  computeResearchProvenanceUpdate,
  computeResolvedLibrariesUpdate,
  computeApplicableAdrsUpdate,
  parseTicketContent,
  withTicketLock,
  writeTicketAtomically,
  type ChecklistRenderMode,
  type ParsedTicket,
  type TicketDraft,
} from "../../ticket-file.ts";
import { implementationCommitFromAudit } from "../../verify-analysis.ts";
import {
  mergeApprovalFromAudit,
  reviewApprovalFromAudit,
  verificationPassFromAudit,
} from "../../merge-analysis.ts";
import { roleForState } from "../../state-machine.ts";
import { runAgent, DispatchError } from "../dispatch.ts";
import { threadIdForTicket } from "../langgraph/checkpointer.ts";
import type { Envelope } from "../envelope.ts";
import type { Role } from "../langgraph/roles.ts";
import {
  findTicketByNN,
  writeRefusal,
} from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

// The audit actor for a dispatch is the worker that ran, keyed by role. CI in
// this phase is an engine-shell concern, so the `ci` role records the run
// under the Orchestrator's identity; every other role maps to its dedicated
// Sub-agent identity. The map is exhaustive over the LangGraph `Role` union so
// a role added to `langgraph/roles.ts` but missing here is a compile error —
// never a silent audit mis-attribution.
const ROLE_ACTOR_IDS: Record<Role, string> = {
  triage: "dsf-triage",
  refine: "dsf-refine",
  implement: "dsf-implement",
  ci: "dsf-orchestrator",
  review: "dsf-review",
  verify: "dsf-verify",
  merge: "dsf-merge",
};

function actorForRole(role: string): DecisionActor {
  if (!(role in ROLE_ACTOR_IDS)) {
    throw new Error(`no audit actor mapped for dispatch role '${role}'`);
  }
  return { actorType: "agent", actorId: ROLE_ACTOR_IDS[role as Role] };
}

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
// The leading `NN` of a ticket filename (`<NN>-<slug>.md` in the tracker
// layout `.scratch/<feature>/issues/`). `null` when the filename has no
// numeric prefix, so callers can fall back to a stable literal.
function ticketNumberFromPath(ticketPath: string): string | null {
  const match = /^(\d+)/.exec(basename(ticketPath));
  return match ? (match[1] ?? null) : null;
}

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
      // Keep the reason's head AND its trailing binding (`[commit: <sha>; ...]`,
      // `[review: approved; commit <sha>; ...]`, `[verification: ...; commit
      // <sha>; ...]`). Bindings ride at the END of the reason — a plain head
      // truncation hides the exact commit the sub-agent must pin, and the model
      // falls back to an invented SHA (QA sweep 2026-09-25: verify mirrored a
      // fabricated SHA from review's T18 event instead of the T11 pin). The
      // head keeps the human-readable verdict; the bridge elides the middle.
      const reason = event.reason;
      const shown =
        reason.length <= 320
          ? reason
          : `${reason.slice(0, 160)} … ${reason.slice(-140)}`;
      lines.push(
        `- ${event.event_type} ${event.transition_id || "(no-id)"} ` +
          `${event.from_state} -> ${event.to_state} ` +
          `at ${event.timestamp} (${shown})`,
      );
    }
  }
  return lines.join("\n");
}

// Refine workers deliver the spec either as a file they wrote (`uri` +
// `content_sha256`, the canonical artifact shape) or, when the harness leaves
// them no usable write tool, as inline `content`. The engine persists the
// inline shape to `cwd/.scratch/<feature>/spec.md` (ticket 17) and
// canonicalizes the artifact BEFORE the transition decision, so:
//   - `decide` (orchestrator-decide.ts T06) finds the claimed file on disk
//     when it reads `refine_analysis.spec_path`;
//   - the audit trail records a canonical artifact, not a transient inline
//     payload;
//   - downstream roles (implement) read the spec from `.scratch/.../spec.md`.
// Only `specification` artifacts are materialized, and only when they carry
// inline content. A canonical artifact is left untouched.
export async function hydrateSpecArtifacts(args: {
  envelope: Envelope;
  cwd: string;
  feature: string;
}): Promise<void> {
  const { envelope, cwd, feature } = args;
  if (envelope.kind !== "refine") return;

  const fallbackPath = resolve(cwd, ".scratch", feature, "spec.md");
  const ts = new Date().toISOString();

  for (const artifact of envelope.output_artifacts) {
    if (artifact.type !== "specification") continue;
    if (!("content" in artifact) || artifact.content.length === 0) continue;

    const inline = artifact as Envelope["output_artifacts"][number] & {
      content: string;
    };
    const wantsTarget = inline.uri !== undefined && !inline.uri.startsWith("inline://");
    const targetPath =
      inline.uri !== undefined && !inline.uri.startsWith("inline://")
        ? resolve(cwd, inline.uri)
        : fallbackPath;

    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, inline.content, "utf8");

    inline.uri = targetPath;
    inline.content_sha256 ??=
      createHash("sha256").update(inline.content).digest("hex");
    inline.created_at ??= ts;
    // Canonicalize: drop the transient inline payload once it is on disk.
    delete (inline as { content?: string }).content;
  }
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
          `dispatch is not available for state '${ticket.status}'; ` +
          "this state has no dispatchable role (human gates run via " +
          "`dsf answer-gate`; needs-info and wontfix are resolved by other verbs)",
      };
    }

    const promptArgs = renderPromptArgs({ ticket, feature: args.feature });
    // The ticket's `<NN>` from its filename (`<NN>-<slug>.md`), shared by the
    // LangGraph threadId (ticket 11) and the per-ticket worktree scope
    // (ticket 12).
    const ticketNN = ticketNumberFromPath(ticket.filePath) ?? "unknown";
    const timestamp = new Date().toISOString();
    const actor = actorForRole(role);

    // Merge-role context (ticket 09; 2026-09-25 sweep fix): the deterministic
    // merge subgraph pins the T28 audit bindings from the ticket's own audit
    // trail — the T11 implementation commit the human approval referenced, and
    // the review/verification/approval artifact ids from the last T18/T20/T26
    // events — so the merge record carries the real proof ids instead of
    // placeholders and the step-9i gate can resolve them. Every other role
    // ignores these fields.
    const mergeCtx =
      role === "merge"
        ? {
            approvedCommitSha:
              implementationCommitFromAudit(ticket.auditEvents) ?? undefined,
            mergeRecordCtx: {
              ticket_id: ticket.filePath,
              review_artifact_id:
                reviewApprovalFromAudit(ticket.auditEvents) ?? "review-unknown",
              verification_artifact_id:
                verificationPassFromAudit(ticket.auditEvents) ?? "verification-unknown",
              human_approval_id:
                mergeApprovalFromAudit(ticket.auditEvents) ?? "approval-unknown",
            },
          }
        : {};

    let envelope: Envelope;
    try {
      envelope = await runAgent({
        role,
        promptArgs,
        cwd: args.cwd,
        // Ticket 11: the production dispatch threads the per-ticket threadId
        // `<feature>-<NN>` (derived from the ticket filename) so LangGraph
        // persists and resumes each ticket's runs under a stable key.
        threadId: threadIdForTicket({
          feature: args.feature,
          ticketNN,
        }),
        // Ticket 12: give the dispatch this ticket's scope so a
        // `workspace.kind: "worktree"` config isolates the worker inside
        // `<DSF_HOME>/.worktrees/<feature>/<NN>/`.
        ticketScope: { feature: args.feature, nn: ticketNN },
        ...mergeCtx,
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
        actor_type: actor.actorType,
        actor_id: actor.actorId,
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

    // Persist any inline refine artifact before the decision reads it
    // (ticket 17) — see `hydrateSpecArtifacts`.
    let augmentedTicket: ParsedTicket = ticket;
    if (envelope.kind === "refine") {
      await hydrateSpecArtifacts({
        envelope,
        cwd: args.cwd,
        feature: args.feature,
      });
      // ADR-0014: refine wrote spec.md, so render the body checklist now
      // and feed the post-render body into the decision. The mode is
      // `replace` for the first T06 and `append` for any subsequent T06
      // (re-dispatch after a T09 request_changes). Detection: scan the
      // ticket's audit log for a prior body-checklist render event.
      const specPath = resolve(args.cwd, envelope.refine_analysis.spec_path);
      const hasPriorRender = ticket.auditEvents.some(
        (e) =>
          e.event_type === "note" &&
          e.reason.startsWith("acceptance-criteria checklist"),
      );
      const mode: ChecklistRenderMode = hasPriorRender ? "append" : "replace";
      // Defensive read: in replay-cassette mode the spec artifact is
      // virtual (no inline content, no on-disk file), so the file
      // legitimately does not exist. Skip the render in that case;
      // the body checklist is left untouched.
      let specContent: string | null = null;
      try {
        await access(specPath);
        specContent = await readFile(specPath, "utf8");
      } catch {
        specContent = null;
      }
      if (specContent === null) {
        // No spec.md on disk; proceed with the transition without a
        // body-checklist render. The audit log carries no render note.
      } else {
        const rendered = computeAcceptanceChecklistUpdate({
          ticket: augmentedTicket,
          specContent,
          mode,
          operationId: envelope.operation_id,
          transitionId: "T06",
        });
        if (!rendered.ok) {
          const rejectionEvent: AuditEvent = {
            event_id: args.generateEventId(),
            ticket_id: ticket.filePath,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: envelope.operation_id,
            reason: `acceptance-checklist render failed: ${rendered.reason}`,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(
            args.ticketPath,
            rejectionEvent,
          );
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "ACCEPTANCE_CHECKLIST_RENDER_FAILED",
            message: rendered.reason,
          };
        }
        if (rendered.changed) {
          augmentedTicket = {
            ...ticket,
            body: rendered.newBody,
            auditEvents: [...ticket.auditEvents, rendered.auditEvent],
          };
        }
      }
      // Render research provenance and resolved libraries from spec.md
      // (ADR-0018 augmentation). Same pattern as the AC checklist render:
      // read spec.md, compute update, apply to augmentedTicket.
      for (const compute of [
        () => computeResearchProvenanceUpdate({
          ticket: augmentedTicket,
          specContent: specContent ?? "",
          operationId: envelope.operation_id ?? "",
          transitionId: "T06",
        }),
        () => computeResolvedLibrariesUpdate({
          ticket: augmentedTicket,
          specContent: specContent ?? "",
          operationId: envelope.operation_id ?? "",
          transitionId: "T06",
        }),
      ]) {
        const result = compute();
        if (!result.ok) {
          const rejectionEvent: AuditEvent = {
            event_id: args.generateEventId(),
            ticket_id: ticket.filePath,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: envelope.operation_id,
            reason: `research/libraries render failed: ${result.reason}`,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(args.ticketPath, rejectionEvent);
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "RESEARCH_RENDER_FAILED",
            message: result.reason,
          };
        }
        if (result.changed) {
          augmentedTicket = {
            ...augmentedTicket,
            body: result.newBody,
            auditEvents: [...augmentedTicket.auditEvents, result.auditEvent],
          };
        }
      }
    }
      // Applicable ADRs render reads from the audit trail, not spec.md.
      // Always run it so the field is populated when the ticket has a
      // narrowing event (even in replay-cassette mode where specContent is null).
      {
        const result = computeApplicableAdrsUpdate({
          ticket: augmentedTicket,
          operationId: envelope.operation_id,
          transitionId: "T06",
        });
        if (!result.ok) {
          const rejectionEvent: AuditEvent = {
            event_id: args.generateEventId(),
            ticket_id: ticket.filePath,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: envelope.operation_id,
            reason: `render failed: ${result.reason}`,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(args.ticketPath, rejectionEvent);
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "RESEARCH_RENDER_FAILED",
            message: result.reason,
          };
        }
        if (result.changed) {
          augmentedTicket = {
            ...augmentedTicket,
            body: result.newBody,
            auditEvents: [...augmentedTicket.auditEvents, result.auditEvent],
          };
        }
      }

    const decision = decide({
      envelope,
      ticket: augmentedTicket,
      actor,
      timestamp,
      generateEventId: args.generateEventId,
    });

    if (decision.kind === "rejection") {
      // Use the augmented ticket (post-render body) so the rejection
      // write preserves any body-checklist render the compute already
      // produced. `appendAuditEventToTicketLocked` reads the file, which
      // still has the pre-render body; the dispatch verb owns the
      // post-render body until the final write.
      const draft: TicketDraft = {
        status: augmentedTicket.status,
        body: augmentedTicket.body,
        auditEvents: [...augmentedTicket.auditEvents, decision.auditEvent],
        evidenceSha: augmentedTicket.evidenceSha,
        evidenceRecordedAt: augmentedTicket.evidenceRecordedAt,
      };
      await writeTicketAtomically(args.ticketPath, draft);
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