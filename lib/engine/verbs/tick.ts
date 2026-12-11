// `l3sf tick <NN> [--feature=<slug>] [--repo=<path>]
//                [--on-gate=<pause|report|skip>] [--dry-run]
//                [--max-wallclock=<duration>]` — single-ticket advance
// (F1 of the l3sf-automation-features plan). The verb reads the ticket's
// current state and either:
//   - dispatches the resolved Sub-agent exactly once (when the state has a
//     dispatchable role), then exits 0 with the same JSON summary `l3sf
//     dispatch` would have written;
//   - recognises a terminal state and refuses with `TICKET_TERMINAL`,
//     exit 1 (mirrors `l3sf resume`);
//   - recognises a human-gate state and either pauses (no stdout, exit 0),
//     reports the gate hint on stdout (line-delimited JSON, exit 0), or
//     skips silently (no stdout, exit 0) — selected by `--on-gate`;
//   - refuses `needs-info` / `wontfix` with `TICKET_NOT_RESUMABLE` (the
//     same refusal `l3sf resume` produces);
//   - refuses a missing NN with `TICKET_NOT_FOUND`, an ambiguous NN with
//     `AMBIGUOUS_TICKET`, a missing NN with `TICKET_NOT_SPECIFIED`.
//
// The verb composes `dispatchUnderLock` directly (not the `dispatch` verb
// subprocess) so the per-ticket flock and the Sqlite checkpointer own the
// entire dispatch lifecycle in one process. This is what makes `tick` a
// safe primitive for a cron tick: a SIGKILLed tick leaves the per-ticket
// state on disk; the next `l3sf tick` against the same ticket resumes the
// same `<feature>-<NN>` LangGraph thread from the last good checkpoint.
//
// `--max-wallclock=<duration>` bounds the wallclock the verb is allowed
// to spend on a single dispatch. When tripped, the verb abandons the
// dispatch, the checkpointer records the partial run, and the verb exits
// 1 with `TICKET_TIMEOUT`. The next tick resumes.
//
// `--dry-run` prints the predicted role + transition (no dispatch, no
// audit event, exit 0) so a cron script can preview the next step without
// invoking a worker.
//
// Failure modes (mirrored from `l3sf resume` + `l3sf dispatch`):
//
//   TICKET_NOT_SPECIFIED      — no <NN> positional argument.
//   TICKET_NOT_FOUND          — no ticket matches the NN (or feature).
//   AMBIGUOUS_TICKET          — NN matches multiple features.
//   TICKET_TERMINAL           — current state is `done` or `wontfix`.
//   TICKET_NOT_RESUMABLE      — current state has no dispatchable role
//                               (e.g. `needs-info`).
//   TICKET_TIMEOUT            — `--max-wallclock` tripped.
//   TICKET_LOCKED             — another process holds the per-ticket flock.
//   DISPATCH_REJECTED         — the dispatch primitive refused the
//                               proposed transition; the rejection is
//                               already on the ticket's audit log.
//   DISPATCH_FAILED           — the dispatch primitive raised (binary
//                               missing, spawn failure, envelope
//                               extraction / validation). The tool-loop's
//                               typed codes (TOOL_LOOP_BUDGET_EXHAUSTED,
//                               ENVELOPE_PARSE_FAILED) surface verbatim
//                               instead of this generic code.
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
  type TicketState,
} from "../../state-machine.ts";
import { dispatchUnderLock } from "./dispatch.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

type OnGateMode = "pause" | "report" | "skip";

function parseOnGate(raw: unknown): OnGateMode {
  if (raw === "pause" || raw === "report" || raw === "skip") return raw;
  return "report";
}

function parseMaxWallclockMs(raw: unknown): number | null {
  if (raw === undefined) return null;
  if (typeof raw !== "string" || raw.length === 0) return null;
  // Accept plain milliseconds ("60000") and short suffixes ("30s", "5m",
  // "1h") for the human-readable form. Anything else returns null (i.e.
  // unbounded) and the verb continues without a cap. A future ticket can
  // add strict-mode validation if a misconfigured cap becomes a problem.
  const m = /^(\d+)(ms|s|m|h)?$/.exec(raw);
  if (m === null) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  switch (m[2]) {
    case "h":
      return n * 60 * 60 * 1000;
    case "m":
      return n * 60 * 1000;
    case "s":
      return n * 1000;
    default:
      return n;
  }
}

function gateHint(state: TicketState, nn: string, feature: string | null): string {
  // Pick a representative first decision for the gate state. The human can
  // pick any decision from the menu; this just gives the cron script a
  // copy-pasteable command that won't be rejected as INVALID_DECISION.
  const firstDecision: Record<TicketState, string> = {
    "spec-awaiting-human": "approve_refinement",
    "awaiting-human-decision": "ship",
    "ready-to-merge": "merge-not-a-human-gate",
    "needs-triage": "",
    "needs-info": "",
    "ready-to-spec": "",
    "ready-to-implement": "",
    "ready-for-ci": "",
    "ready-for-review": "",
    "ready-for-verify": "",
    done: "",
    blocked: "",
    wontfix: "",
  };
  const decision = firstDecision[state];
  if (decision.length === 0) return "";
  return (
    `l3sf answer-gate ${nn} --decision=${decision}` +
    (feature !== null ? ` --feature=${feature}` : "")
  );
}

function gateDirections(state: TicketState): string {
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
      message:
        "usage: l3sf tick <NN> [--feature=<slug>] [--on-gate=<pause|report|skip>] [--dry-run] [--max-wallclock=<duration>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0 ? featureFlag : null;

  const onGate = parseOnGate(args.flags["on-gate"]);
  const dryRun = args.flags["dry-run"] === true;
  const maxWallclockMs = parseMaxWallclockMs(args.flags["max-wallclock"]);

  let lookup;
  try {
    lookup = await findTicketByNN(args.cwd, nn, feature);
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_LOOKUP_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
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

  // Read the ticket once to classify. We re-read inside dispatchUnderLock
  // (which holds the flock); this read is for the gate / dry-run / state
  // classification paths.
  let content: string;
  let initialState: TicketState;
  try {
    content = await readFile(lookup.entry.absolutePath, "utf8");
    initialState = parseTicketContent(lookup.entry.absolutePath, content).status;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_READ_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }

  if (isTerminalState(initialState)) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_TERMINAL",
      message: `ticket is in terminal state '${initialState}'; nothing to tick`,
    });
    return 1;
  }

  const isGate = (HUMAN_GATE_STATES as readonly string[]).includes(initialState);
  if (isGate) {
    if (onGate === "report") {
      args.stdout.write(
        JSON.stringify({
          kind: "awaiting_human_decision",
          state: initialState,
          gate: gateDirections(initialState),
          next_command: gateHint(initialState, nn, feature),
        }) + "\n",
      );
    }
    // on-gate=pause and on-gate=skip both produce no stdout; the difference
    // is intent (pause = "I might come back", skip = "ignore") but the verb
    // does not surface a different exit code today. Both exit 0 so the cron
    // tick can keep going to the next ticket.
    return 0;
  }

  // needs-info / wontfix have no dispatchable role; the verb refuses the
  // same way `l3sf resume` does, so a cron tick that targets one of these
  // tickets logs a refusal and moves on.
  const predictedRole = roleForState(initialState);
  if (predictedRole === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_NOT_RESUMABLE",
      message:
        `ticket is in state '${initialState}'; no Sub-agent dispatch lands from this ` +
        "state (needs-info and wontfix have no current-scope Sub-agent to run).",
    });
    return 1;
  }

  if (dryRun) {
    // Predict the next transition by looking up the first legal transition
    // from the current state. Current scope has exactly one transition per active
    // state (modulo the gate / blocked cases handled above), so the first
    // one in legalTransitionsFrom is the prediction. We don't run anything.
    args.stdout.write(
      JSON.stringify({
        kind: "dry_run",
        role: predictedRole,
        from_state: initialState,
        // We don't have a way to predict the target state without running
        // the worker (the proposed_state lives in the worker's envelope),
        // so we report only the role + from_state. A future ticket can
        // add a static map (e.g. "refine always proposes
        // spec-awaiting-human from ready-to-spec") but that would be a
        // leaky contract.
        ticket_id: lookup.entry.relativePath,
      }) + "\n",
    );
    return 0;
  }

  // Run the dispatch under the per-ticket flock with the wallclock cap.
  // We run dispatchUnderLock directly (not the dispatch verb subprocess)
  // so the lock + Sqlite checkpointer lifecycle is owned by the same
  // process.
  const dispatchPromise = dispatchUnderLock({
    ticketPath: lookup.entry.absolutePath,
    feature: lookup.entry.feature,
    cwd: args.cwd,
  });

  let timeoutHandle: NodeJS.Timeout | null = null;
  let timedOut = false;
  const dispatchOutcome = await (maxWallclockMs !== null
    ? Promise.race([
        dispatchPromise,
        new Promise<null>((resolve) => {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            resolve(null);
          }, maxWallclockMs);
        }),
      ])
    : dispatchPromise);
  if (timeoutHandle !== null) {
    clearTimeout(timeoutHandle);
  }

  if (timedOut || dispatchOutcome === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_TIMEOUT",
      message:
        `l3sf tick stopped after ${maxWallclockMs ?? 0}ms on ticket '${nn}'. ` +
        "The dispatch was abandoned; the Sqlite checkpointer persists the partial " +
        "run so the next `l3sf tick` against the same ticket resumes the same thread.",
    });
    return 1;
  }

  if (dispatchOutcome.kind === "applied") {
    // Emit the same line-delimited JSON summary `l3sf dispatch` writes on
    // a successful dispatch. The shape matches `dispatch.ts:1012-1019`.
    args.stdout.write(
      JSON.stringify({
        kind: "transition",
        transition_id: dispatchOutcome.transitionId,
        from_state: dispatchOutcome.fromState,
        to_state: dispatchOutcome.toState,
        event_id: dispatchOutcome.event.event_id,
      }) + "\n",
    );
    return 0;
  }

  // The dispatch primitive refused. Map the failure to a tick-shaped
  // refusal. The dispatch verb already wrote a typed refusal to its own
  // stderr; we mirror it on tick's stderr so a cron tick that captures
  // only the tick verb's output still sees the reason.
  writeRefusal(args.stderr, {
    kind: "refused",
    refusalCode: dispatchOutcome.refusalCode,
    message: dispatchOutcome.message,
  });
  return 1;
};
