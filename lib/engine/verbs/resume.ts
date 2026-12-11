// `l3sf resume <NN> [--feature=<slug>]` — continue a ticket from its current
// state, dispatching whichever Sub-agent or human-gate answer the workflow is
// blocking on (ticket 04; spec ID #23). The verb:
//
//   1. Reads the ticket via `findTicketByNN`.
//   2. Maps the ticket's current state to the verb / Sub-agent that is pending:
//        - dispatchable states (needs-triage, ready-to-spec,
//          ready-to-implement, ready-for-ci, ready-for-review,
//          ready-for-verify, ready-to-merge) → delegated to the dispatch verb,
//          which resolves the role for the current state (triage, refine,
//          implement, ci, review, verify, merge) and runs the Sub-agent.
//        - human-gate states         → the human must answer via
//                                       `l3sf answer-gate <NN> --decision=<d>`;
//                                       resume prints the actionable error.
//        - terminal states (done, wontfix) → refused: nothing to resume.
//        - needs-info / wontfix (non-terminal) → refused: no current-scope Sub-agent
//          runs from those states.
//   3. Idempotency: when the next verb is `dispatch`, resume calls the dispatch
//      verb handler under the same arguments; the dispatch verb holds the
//      per-ticket `flock` for its full lifecycle, so re-running `l3sf resume`
//      against a mid-dispatch ticket races the same way as re-running
//      `l3sf dispatch` would. When the next verb is a human gate, resume simply
//      refuses with a clear `AWAITING_HUMAN_DECISION` message — no state
//      change happens, and the human can re-run with the right --decision.
//
// Failure modes:
//
//   TICKET_NOT_SPECIFIED      — no <NN> positional argument.
//   TICKET_NOT_FOUND          — no ticket matches the NN (or feature).
//   AMBIGUOUS_TICKET          — NN matches multiple features.
//   TICKET_TERMINAL           — current state is `done` or `wontfix`.
//   TICKET_NOT_RESUMABLE      — current state has no next verb in the current scope.
//   AWAITING_HUMAN_DECISION   — current state is a human-gate state and the
//                               human must record the decision via
//                               `l3sf answer-gate`. Exits 1 so the user
//                               notices the actionable hint printed to stdout.
import { readFile } from "node:fs/promises";

import {
  HUMAN_GATE_STATES,
  findTicketByNN,
  writeRefusal,
} from "../ticket-index.ts";
import {
  parseTicketContent,
} from "../../ticket-file.ts";
import {
  isTerminalState,
  roleForState,
} from "../../state-machine.ts";
import { handle as dispatchHandler } from "./dispatch.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

function isHumanGateState(state: string): boolean {
  return (HUMAN_GATE_STATES as readonly string[]).includes(state);
}

function gateDirections(state: string): string {
  switch (state) {
    case "spec-awaiting-human":
      return "approving / requesting changes / rejecting the refined specification (T08/T09/T10)";
    case "awaiting-human-decision":
      return "recording the ship / iterate / kill / scope-change decision (T24/T25/T26/T27)";
    case "ready-to-merge":
      return "running the Merge Sub-agent: invoke `l3sf dispatch <NN>` after CI / review / verification are green; the merge gate is not a human gate in the current scope (T28 / T29)";
    default:
      return "(unknown)";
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
      message: "usage: l3sf resume <NN> [--feature=<slug>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0 ? featureFlag : null;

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

    const content = await readFile(lookup.entry.absolutePath, "utf8");
    const ticket = parseTicketContent(lookup.entry.absolutePath, content);
    const state = ticket.status;

    // Terminal states: no resume possible.
    if (isTerminalState(state)) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_TERMINAL",
        message: `ticket is in terminal state '${state}'; nothing to resume`,
      });
      return 1;
    }

    // Human-gate states: route the user to `l3sf answer-gate` with the legal
    // decisions. We don't auto-record a decision; the human must pick.
    if (isHumanGateState(state)) {
      args.stdout.write(
        JSON.stringify({
          kind: "awaiting_human_decision",
          state,
          gate: gateDirections(state),
          // Each human-gate state has a finite set of legal decisions; the
          // verb refuses out-of-set choices via INVALID_DECISION_FOR_STATE.
          next_command:
            `l3sf answer-gate ${nn} --decision=<decision>` +
            (feature !== null ? ` --feature=${feature}` : ""),
        }) + "\n",
      );
      // Exit 1 (not 2 or 0) because the verb did not advance the ticket;
      // a non-zero exit signals to callers (CI, shell scripts) that the
      // ticket is still blocked on a human action.
      return 1;
    }

    // Sub-agent dispatchable states: delegate to the dispatch verb with the
    // same arguments. Since ticket 05 the dispatch verb resolves the role from
    // the ticket's state (`roleForState`) and runs every current-scope Sub-agent —
    // triage, refine, implement, ci, review, verify, merge — so a resumeable
    // ticket is simply handed to `l3sf dispatch`.
    const role = roleForState(state);
    if (role !== null) {
      // `dispatch` reads its own positional/flags from VerbArgs, so we hand
      // it the same shape and let it own the per-ticket `flock` lifecycle.
      return await dispatchHandler({
        ...args,
        positional: [nn, ...args.positional.slice(1)],
      });
    }

    // States with no dispatchable role (needs-info, wontfix; the gates and
    // terminal states are handled above). Fail with a clear hint so a user
    // running `l3sf resume` against such a ticket knows what to do.
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_NOT_RESUMABLE",
      message:
        `ticket is in state '${state}'; no Sub-agent dispatch lands from this ` +
        "state (needs-info and wontfix have no current-scope Sub-agent to run). " +
        "For human-gate states, pass the human decision via " +
        "`l3sf answer-gate <NN> --decision=<decision>`.",
    });
    return 1;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "RESUME_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};
