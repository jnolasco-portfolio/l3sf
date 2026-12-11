// `l3sf answer-gate <NN> --decision=<decision> [--feature=<slug>] [--gh-repo=<owner/repo>]` — record a
// human-gate decision and resume the workflow (ticket 04). The verb:
//
//   1. Acquires the per-ticket `flock` (ADR-0003) before reading or writing
//      and releases on exit (success or failure).
//   2. Verifies the ticket is at a human-gate state.
//   3. Verifies the decision is legal for the current state (per-state
//      vocabulary below).
//   4. Builds a `human_gate` envelope with the decision, an explicit
//      `approval` output artifact, and the `proposed_state` derived from the
//      decision.
//
// Per-state decision vocabulary (ticket 04; any deviation exits 1 with
// `INVALID_DECISION_FOR_STATE`):
//
//   spec-awaiting-human     → approve_refinement | request_changes | reject
//                              (T08 → ready-to-implement, T09 → ready-to-spec,
//                              T10 → wontfix)
//   awaiting-human-decision → ship | iterate | kill | approve_scope_change |
//                              roll_back | request_changes | free_form_decision
//                              (ship → T26, iterate/roll_back/request_changes/
//                              free_form_decision → T24, kill → T27,
//                              approve_scope_change → T25)
//   ready-to-merge          → no transitions defined in current scope; the verb
//                              refuses and tells the user to run the Merge
//                              Sub-agent instead (T28 is the only legal exit
//                              and the merge agent runs that, not a human).
//
// Each verb exit uses atomic `.tmp` + `mv` (inherited from
// `appendAuditEventToTicketLocked` / `writeTicketAtomically` in
// `lib/ticket-file.ts`). The failure path appends a `rejection` audit event
// with the error reason before returning exit 1.
//
// Failure modes:
//
//   TICKET_NOT_SPECIFIED     — no <NN> positional argument.
//   TICKET_NOT_FOUND         — no ticket matches the NN (or feature).
//   AMBIGUOUS_TICKET         — NN matches multiple features.
//   TICKET_NOT_AT_HUMAN_GATE — current state is not a human-gate state.
//   INVALID_DECISION_FOR_STATE — decision is not legal for the current state.
//   GATE_REJECTED            — `decide` refused the proposed transition
//                              (the audit reason is recorded and surfaced).
//   GATE_READ_FAILED         — I/O failure unrelated to the above.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { decide, type DecisionActor } from "../../orchestrator-decide.ts";
import { canonicalTicketId, type AuditEvent } from "../../audit-log.ts";
import {
  appendAuditEventToTicketLocked,
  parseTicketContent,
  withTicketLock,
  writeTicketAtomically,
  type ParsedTicket,
} from "../../ticket-file.ts";
import {
  HUMAN_GATE_DECISIONS,
  isHumanGateDecision,
  type HumanGateDecision,
} from "../../refine-analysis.ts";
import type { TicketState } from "../../state-machine.ts";
import type { Envelope } from "../envelope.ts";
import {
  findTicketByNN,
  HUMAN_GATE_STATES,
  writeRefusal,
} from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";
import { provideDecisionViaMenu } from "./answer-gate-menu.ts";
import {
  defaultGhShellOut,
  getGhAnswerGateRuntime,
  loadTrackerKind,
} from "./answer-gate-github.ts";
import { createInterface, type Interface as RLInterface } from "node:readline/promises";

const ACTOR: DecisionActor = {
  actorType: "human",
  actorId: "human-answer-gate",
};

// The current-scope human-gate transitions `human_gate` envelopes can drive
// (T08–T10, T24–T27). The mapping is `decision` → `proposed_state`, scoped by
// the ticket's current `from_state`. The verb refuses combinations not listed
// here with `INVALID_DECISION_FOR_STATE` (which guards against typo'd decisions
// and against decisions the state machine has no transition for).
interface DecisionRoute {
  readonly from: TicketState;
  readonly to: TicketState;
}

const DECISION_ROUTES: Record<HumanGateDecision, readonly DecisionRoute[]> = {
  approve_refinement: [
    { from: "spec-awaiting-human", to: "ready-to-implement" },
  ],
  request_changes: [
    { from: "spec-awaiting-human", to: "ready-to-spec" },
    { from: "awaiting-human-decision", to: "ready-to-implement" },
  ],
  reject: [
    { from: "spec-awaiting-human", to: "wontfix" },
  ],
  approve_scope_change: [
    { from: "awaiting-human-decision", to: "ready-to-spec" },
  ],
  roll_back: [
    { from: "awaiting-human-decision", to: "ready-to-implement" },
  ],
  ship: [
    { from: "awaiting-human-decision", to: "ready-to-merge" },
  ],
  iterate: [
    { from: "awaiting-human-decision", to: "ready-to-implement" },
  ],
  kill: [
    { from: "awaiting-human-decision", to: "wontfix" },
  ],
  free_form_decision: [
    { from: "awaiting-human-decision", to: "ready-to-implement" },
  ],
};

// Human-gate states `l3sf answer-gate` accepts (`HUMAN_GATE_STATES`, shared
// with `l3sf resume`). `ready-to-merge` is included for completeness but the
// routing table is empty for it (current scope has no human-driven transitions from
// `ready-to-merge`); the verb still validates the state and refuses with a
// clear message rather than silently no-op'ing.

// Lookup helpers ---------------------------------------------------------------

function parseDecision(raw: unknown): HumanGateDecision | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  return isHumanGateDecision(raw) ? raw : null;
}

function routeFor(
  decision: HumanGateDecision,
  fromState: TicketState,
): DecisionRoute | null {
  const routes = DECISION_ROUTES[decision];
  for (const route of routes) {
    if (route.from === fromState) return route;
  }
  return null;
}

// Envelope construction --------------------------------------------------------

function buildAnswerGateEnvelope(args: {
  ticket: ParsedTicket;
  route: DecisionRoute;
  decision: HumanGateDecision;
  rationale: string;
  // Spec-gate decisions (T08–T10) reference the exact spec and acceptance-
  // criteria versions being approved/rejected; awaiting-human-decision gates
  // (T24–T27) carry no such reference and leave them empty. The orchestrator's
  // step 9d enforces the split: the empty string refuses T08–T10 and is
  // accepted for T24–T27.
  specVersion: string;
  acceptanceCriteriaVersion: string;
}): Envelope {
  const ts = new Date().toISOString();
  const artifactId = `artifact-approval-${args.ticket.filePath.replace(/[^A-Za-z0-9]/g, "-")}-${randomUUID()}`;
  // The approval artifact's content is the serialized decision itself (there
  // is no sidecar file), so its hash is a real SHA-256 of that payload rather
  // than a placeholder.
  const approvalPayload = JSON.stringify({
    decision: args.decision,
    spec_version: args.specVersion,
    acceptance_criteria_version: args.acceptanceCriteriaVersion,
    rationale: args.rationale,
    ticket: args.ticket.filePath,
    decided_at: ts,
  });
  const agentResult: Envelope = {
    kind: "human_gate",
    operation_id: `op-answer-gate-${randomUUID()}`,
    ticket_id: canonicalTicketId(args.ticket.filePath),
    agent: "l3sf-human-gate",
    status: "succeeded",
    proposed_state: args.route.to,
    current_state_observed: args.route.from,
    reason: args.rationale,
    output_artifacts: [
      {
        artifact_id: artifactId,
        type: "approval",
        uri: `inline://answer-gate/${args.ticket.filePath}`,
        content_sha256: createHash("sha256").update(approvalPayload).digest("hex"),
        created_at: ts,
      },
    ],
    evidence_refs: [{ artifact_id: artifactId }],
    warnings: [],
    errors: [],
    created_at: ts,
    refine_approval: {
      decision: args.decision,
      spec_version: args.specVersion,
      acceptance_criteria_version: args.acceptanceCriteriaVersion,
      rationale: args.rationale,
    },
  };
  return agentResult;
}

// Locked execution -------------------------------------------------------------

// Runs `decide` under the per-ticket `flock` and applies the resulting
// transition. Returns a typed outcome so the un-locked wrapper can render
// JSON or a refusal without re-entering the lock.
type GateOutcome =
  | {
      kind: "applied";
      exitCode: 0;
      transitionId: string;
      fromState: string;
      toState: string;
      reason: string;
    }
  | {
      kind: "refused";
      exitCode: 1;
      refusalCode:
        | "TICKET_NOT_AT_HUMAN_GATE"
        | "INVALID_DECISION_FOR_STATE"
        | "SPEC_VERSION_REQUIRED"
        | "ACCEPTANCE_CRITERIA_VERSION_REQUIRED"
        | "GATE_REJECTED"
        | "GATE_READ_FAILED";
      message: string;
    };

function generateGateEventId(counter: { value: number }): string {
  counter.value += 1;
  return `evt-answer-gate-${counter.value.toString().padStart(4, "0")}`;
}

function buildRejectionAuditEvent(args: {
  ticket: ParsedTicket;
  reason: string;
  eventId: string;
  timestamp: string;
}): AuditEvent {
  return {
    event_id: args.eventId,
    ticket_id: canonicalTicketId(args.ticket.filePath),
    event_type: "rejection",
    transition_id: "",
    from_state: args.ticket.status,
    to_state: args.ticket.status,
    actor_type: ACTOR.actorType,
    actor_id: ACTOR.actorId,
    operation_id: "answer-gate-refused",
    reason: args.reason,
    evidence_refs: [],
    timestamp: args.timestamp,
  };
}

export async function answerGateUnderLock(args: {
  ticketPath: string;
  decision: HumanGateDecision;
  rationale: string;
  specVersion: string;
  acceptanceCriteriaVersion: string;
}): Promise<GateOutcome> {
  return await withTicketLock(args.ticketPath, async () => {
    const content = await readFile(args.ticketPath, "utf8");
    const ticket = parseTicketContent(args.ticketPath, content);
    const counter = { value: 0 };
    const ts = new Date().toISOString();

    if (!(HUMAN_GATE_STATES as readonly string[]).includes(ticket.status)) {
      const reason =
        `ticket is in state '${ticket.status}', which is not a human-gate state; ` +
        `answer-gate accepts ${HUMAN_GATE_STATES.join(", ")} only`;
      const eventId = generateGateEventId(counter);
      await appendAuditEventToTicketLocked(
        args.ticketPath,
        buildRejectionAuditEvent({ ticket, reason, eventId, timestamp: ts }),
      );
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "TICKET_NOT_AT_HUMAN_GATE",
        message: reason,
      };
    }

    const route = routeFor(args.decision, ticket.status);
    if (route === null) {
      const reason =
        `decision '${args.decision}' is not legal for state '${ticket.status}'; ` +
        `valid decisions for this state are: ${
          Object.entries(DECISION_ROUTES)
            .filter(([, routes]) => routes.some((r) => r.from === ticket.status))
            .map(([d, routes]) => `${d}(${routes.find((r) => r.from === ticket.status)?.to})`)
            .join(", ") || "(none)"
        }`;
      const eventId = generateGateEventId(counter);
      await appendAuditEventToTicketLocked(
        args.ticketPath,
        buildRejectionAuditEvent({ ticket, reason, eventId, timestamp: ts }),
      );
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "INVALID_DECISION_FOR_STATE",
        message: reason,
      };
    }

    // A spec-gate decision is one taken at `spec-awaiting-human` (T08 → approve,
    // T09 → request changes, T10 → reject). The awaiting-human-decision gates
    // (T24–T27) accept `request_changes` too, but there the decision routes to
    // T24 and carries no spec-version reference. Only the spec-gate transitions
    // (T08–T10) require the exact spec + acceptance-criteria versions.
    const isSpecGate = route.from === "spec-awaiting-human";
    if (isSpecGate && args.specVersion.trim().length === 0) {
      const reason =
        `decision '${args.decision}' at the spec gate requires a --spec-version ` +
        "(the exact spec version being decided on)";
      const eventId = generateGateEventId(counter);
      await appendAuditEventToTicketLocked(
        args.ticketPath,
        buildRejectionAuditEvent({ ticket, reason, eventId, timestamp: ts }),
      );
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "SPEC_VERSION_REQUIRED",
        message: reason,
      };
    }
    if (
      isSpecGate &&
      args.acceptanceCriteriaVersion.trim().length === 0
    ) {
      const reason =
        `decision '${args.decision}' at the spec gate requires an ` +
        "--acceptance-criteria-version";
      const eventId = generateGateEventId(counter);
      await appendAuditEventToTicketLocked(
        args.ticketPath,
        buildRejectionAuditEvent({ ticket, reason, eventId, timestamp: ts }),
      );
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "ACCEPTANCE_CRITERIA_VERSION_REQUIRED",
        message: reason,
      };
    }

    const envelope = buildAnswerGateEnvelope({
      ticket,
      route,
      decision: args.decision,
      rationale: args.rationale,
      specVersion: args.specVersion,
      acceptanceCriteriaVersion: args.acceptanceCriteriaVersion,
    });

    const decision = decide({
      envelope,
      ticket,
      actor: ACTOR,
      timestamp: ts,
      ticketPathRelative: canonicalTicketId(args.ticketPath),
      generateEventId: () => generateGateEventId(counter),
    });

    if (decision.kind === "rejection") {
      await appendAuditEventToTicketLocked(
        args.ticketPath,
        decision.auditEvent,
      );
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "GATE_REJECTED",
        message: decision.auditEvent.reason,
      };
    }

    // F2 (triage-hallucination fix): `retry_with_corrective` is a
    // dispatch-verb-only recovery primitive — the answer-gate path
    // (human T08/T09/T10 decisions) has no `runAgent` to re-invoke.
    // Convert to a terminal rejection so the gate surfaces a refused
    // outcome instead of falling through to `decision.newDraft`.
    if (decision.kind === "retry_with_corrective") {
      await appendAuditEventToTicketLocked(
        args.ticketPath,
        decision.auditEvent,
      );
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "GATE_REJECTED",
        message: `retry_with_corrective is not valid at a human gate: ${decision.correctivePrompt}`,
      };
    }

    await writeTicketAtomically(args.ticketPath, decision.newDraft);

    return {
      kind: "applied",
      exitCode: 0,
      transitionId: decision.transitionId,
      fromState: decision.fromState,
      toState: decision.toState,
      reason: decision.auditEvent.reason,
    };
  });
}

// Verb entry point -------------------------------------------------------------

// Production wrapper around `provideDecisionViaMenu` that wires
// `node:readline/promises` for the TTY path and passes `null` (EOF)
// directly for the non-TTY path. The menu helper itself does no I/O,
// so this is the only place that touches the live `process.stdin`.
async function runMenu(args: {
  state: TicketState;
  isTTY: boolean;
  stdout: import("./answer-gate-menu.ts").MenuWritable;
  stderr: import("./answer-gate-menu.ts").MenuWritable;
}): Promise<HumanGateDecision | null> {
  // The non-TTY path needs no readLine — the helper returns null
  // immediately after writing the menu.
  if (!args.isTTY) {
    return await provideDecisionViaMenu({
      state: args.state,
      isTTY: false,
      stdout: args.stdout,
      stderr: args.stderr,
      readLine: async () => null,
    });
  }
  // The readline interface expects a `Writable`-compatible output;
  // our MenuWritable duck type satisfies the minimal interface it
  // requires. The cast is local and the menu helper doesn't touch
  // rl.output directly.
  const rl: RLInterface = createInterface({
    input: process.stdin,
    output: args.stdout as unknown as NodeJS.WritableStream,
  });
  try {
    return await provideDecisionViaMenu({
      state: args.state,
      isTTY: true,
      stdout: args.stdout,
      stderr: args.stderr,
      readLine: async () => {
        try {
          const line = await rl.question("");
          return line;
        } catch {
          // EOF / closed stdin / abort.
          return null;
        }
      },
    });
  } finally {
    rl.close();
  }
}

export const handle: VerbHandler = async (
  args: VerbArgs,
): Promise<number> => {
  const nn = args.positional[0];
  if (nn === undefined || nn === "") {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_NOT_SPECIFIED",
      message:
        "usage: l3sf answer-gate <NN> --decision=<decision> [--feature=<slug>] [--rationale=<text>] [--gh-repo=<owner/repo>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0 ? featureFlag : "";

  const decisionRaw = args.flags["decision"];
  let decision = parseDecision(decisionRaw);

  // --decision missing — defer validation; we'll either render the
  // menu (TTY) or print the legal decisions (non-TTY) below, after the
  // ticket lookup so the menu can be filtered by the current state.
  if (decision === null && decisionRaw !== undefined) {
    // --decision was supplied but not in the vocabulary — refuse
    // immediately without consulting the ticket.
    const validList = HUMAN_GATE_DECISIONS.join(", ");
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "INVALID_DECISION",
      message:
        `--decision must be one of: ${validList}; got ${JSON.stringify(decisionRaw)}`,
    });
    return 1;
  }

  const rationaleFlag = args.flags["rationale"];
  const rationale =
    typeof rationaleFlag === "string" && rationaleFlag.trim().length > 0
      ? rationaleFlag.trim()
      : `human gate decision: ${decision}`;

  // Spec-gate decisions (approve_refinement / request_changes / reject) name
  // the exact spec + acceptance-criteria versions being decided on; the
  // awaiting-human-decision decisions (ship / iterate / kill / etc.) have no
  // such reference. The spec-gate split is resolved under the lock after the
  // ticket's state is known (request_changes also routes to T24 from
  // awaiting-human-decision, where no versions are required).
  const specVersionFlag = args.flags["spec-version"];
  const specVersion =
    typeof specVersionFlag === "string" ? specVersionFlag.trim() : "";
  const acVersionFlag = args.flags["acceptance-criteria-version"];
  const acVersion =
    typeof acVersionFlag === "string" ? acVersionFlag.trim() : "";

  try {
    const lookup = await findTicketByNN(args.cwd, nn, feature === "" ? null : feature);
    if (lookup.kind === "missing") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_NOT_FOUND",
        message:
          feature !== ""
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

    // Tracker detection (ticket 22): if the repo's docs/agents/
    // issue-tracker.md declares `# Issue tracker: GitHub`, the verb
    // branches into the GH-path runtime. The --gh-repo flag is
    // required on the GH path; supplied on a local-tracker repo it
    // refuses (GH_REPO_NOT_APPLICABLE). The flag is parsed early so
    // the validation runs before any menu / locked-transition work.
    const ghRepoFlag = args.flags["gh-repo"];
    const ghRepo =
      typeof ghRepoFlag === "string" && ghRepoFlag.trim().length > 0
        ? ghRepoFlag.trim()
        : "";
    const trackerKind = await loadTrackerKind(args.cwd);
    if (trackerKind === "github" && ghRepo === "") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "GH_REPO_REQUIRED",
        message:
          "tracker is '# Issue tracker: GitHub'; --gh-repo=<owner/repo> is required to dispatch the GH-path runtime",
      });
      return 1;
    }
    if (trackerKind !== "github" && ghRepo !== "") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "GH_REPO_NOT_APPLICABLE",
        message:
          `tracker is '${trackerKind}' (not GitHub); --gh-repo=<owner/repo> is only valid on the GH-path runtime`,
      });
      return 1;
    }
    const useGithubRuntime = trackerKind === "github" && ghRepo !== "";

    // --decision was omitted: render the menu (TTY) or print the legal
    // decisions (non-TTY) so the human can re-run with --decision=<X>.
    // The menu reads stdin synchronously and the lookup above already
    // validated the ticket exists, so any failure here is a user-input
    // issue, not a ticket-state issue. No audit event is recorded —
    // the human hasn't chosen anything yet. The menu runs on BOTH
    // paths: the local verb and the GH-path runtime both require a
    // pre-resolved decision (ticket 20's runtime refuses without one).
    if (decision === null) {
      const ticketContent = await readFile(lookup.entry.absolutePath, "utf8");
      const parsed = parseTicketContent(lookup.entry.absolutePath, ticketContent);
      const ticketState = parsed.status;
      const isTTY =
        typeof (process.stdin as { isTTY?: boolean }).isTTY === "boolean"
          ? (process.stdin as { isTTY?: boolean }).isTTY === true
          : false;
      const picked = await runMenu({
        state: ticketState,
        isTTY,
        stdout: args.stdout,
        stderr: args.stderr,
      });
      if (picked === null) {
        const refusalCode = isTTY ? "NO_DECISION_EOF" : "NO_DECISION_NON_INTERACTIVE";
        const message = isTTY
          ? `no decision selected on stdin; pass --decision=<X> to record one`
          : `no TTY available and --decision was not supplied; pass --decision=<X> ` +
            `(legal decisions for '${ticketState}' were listed above)`;
        writeRefusal(args.stderr, {
          kind: "refused",
          refusalCode,
          message,
        });
        return 1;
      }
      decision = picked;
    }

    if (useGithubRuntime) {
      // The GH-path runtime reads Issue context via `gh issue view`,
      // resolves the local mirror ticket via `gh issue` body metadata,
      // looks up the PR head SHA via `gh pr view`, runs
      // `answerGateUnderLock` for the typed transition, then posts
      // the audit-anchor Issue comment via `postGhIssueComment`. The
      // runtime's outcome shape mirrors `GateOutcome` plus a
      // `warnings` field for soft-fail audit-anchor posts.
      const runtime = getGhAnswerGateRuntime();
      const issueNumber = Number.parseInt(nn, 10);
      if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
        writeRefusal(args.stderr, {
          kind: "refused",
          refusalCode: "INVALID_ISSUE_NUMBER",
          message: `GH-path runtime requires <NN> to be a positive integer issue number; got ${JSON.stringify(nn)}`,
        });
        return 1;
      }
      const ghResult = await runtime({
        issueNumber,
        repo: ghRepo,
        cwd: args.cwd,
        feature: lookup.entry.feature,
        decision,
        shellOut: defaultGhShellOut,
      });
      if (ghResult.kind === "refused") {
        writeRefusal(args.stderr, {
          kind: "refused",
          refusalCode: "GH_RUNTIME_REFUSED",
          message: ghResult.reason,
        });
        return 1;
      }
      const payload: Record<string, unknown> = {
        kind: "transition",
        transition_id: ghResult.transitionId,
        from_state: ghResult.fromState,
        to_state: ghResult.toState,
        reason: ghResult.reason,
      };
      if (ghResult.warnings.length > 0) {
        payload.warnings = ghResult.warnings;
      }
      args.stdout.write(JSON.stringify(payload) + "\n");
      return 0;
    }

    const outcome = await answerGateUnderLock({
      ticketPath: lookup.entry.absolutePath,
      decision,
      rationale,
      specVersion,
      acceptanceCriteriaVersion: acVersion,
    });

    if (outcome.kind === "applied") {
      args.stdout.write(
        JSON.stringify({
          kind: "transition",
          transition_id: outcome.transitionId,
          from_state: outcome.fromState,
          to_state: outcome.toState,
          reason: outcome.reason,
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
      refusalCode: "GATE_READ_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};
