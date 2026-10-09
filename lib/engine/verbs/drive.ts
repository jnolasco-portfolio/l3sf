// `dsf drive <NN> [--feature=<slug>] [--repo=<path>]
//                [--until=<state>] [--budget=<N>]
//                [--on-gate=<pause|report|skip>]
//                [--dry-run] [--max-wallclock=<duration>]` —
// loop-mode single-ticket advance (F2 + F3 of the dsf-automation-features
// plan, replacing the earlier F3 flag-on-resume shortcut). The verb reads
// the ticket's current state and, when the state has a dispatchable role,
// dispatches the resolved Sub-agent, re-reads the ticket, and repeats up
// to `--budget=<N>` times. The loop stops when:
//
//   - the named `--until=<state>` is reached (exit 0 with
//     `{"kind":"reached_until_state",...}`);
//   - a human-gate state is hit (the gate hint is emitted when
//     `--on-gate=report`, otherwise silent; exit 0);
//   - a terminal state is hit (refuses `TICKET_TERMINAL`, exit 1);
//   - the budget runs out before `--until` is reached
//     (refuses `BUDGET_EXHAUSTED`, exit 1);
//   - a single dispatch in the loop fails (refuses with the dispatch's
//     own refusal code, exit 1);
//   - `--max-wallclock` per-dispatch trips (refuses `TICKET_TIMEOUT`).
//
// Why this verb exists separately from `dsf resume`:
//
//   `resume` is the one-step verb — "what's the next thing to do, do it
//   once". The orchestrator decision procedure is per-envelope; there is
//   no "drive until done" loop in the engine today. Putting the loop on
//   resume (via --until / --budget flags) would conflate "one step" and
//   "many steps" in a single verb. The cleaner design is a separate verb
//   for the loop case. The three automation verbs now have distinct
//   intents:
//
//     dsf resume — interactive: what's the next step, run it once.
//     dsf tick   — cron: advance one ticket, stop at gates, never block.
//     dsf drive  — cron: advance one ticket through Sub-agents, stop at
//                  gates. Same as `tick` but loops on dispatchable states
//                  with a budget and an optional --until target.
//
//   `drive` composes `dispatchUnderLock` directly (not the `dispatch` verb
//   subprocess) so the per-ticket flock and the Sqlite checkpointer own
//   the entire loop in one process. A SIGKILLed `drive` leaves per-ticket
//   state on disk; the next `dsf drive` against the same ticket resumes
//   the same `<feature>-<NN>` LangGraph thread from the last good
//   checkpoint.
//
// Failure modes (mirrored from `dsf resume` + `dsf dispatch` + `dsf tick`):
//
//   TICKET_NOT_SPECIFIED      — no <NN> positional argument.
//   TICKET_NOT_FOUND          — no ticket matches the NN (or feature).
//   AMBIGUOUS_TICKET          — NN matches multiple features.
//   TICKET_TERMINAL           — current state is `done` or `wontfix`.
//   TICKET_NOT_RESUMABLE      — current state has no dispatchable role
//                               (e.g. `needs-info`).
//   TICKET_TIMEOUT            — `--max-wallclock` tripped on a dispatch.
//   BUDGET_EXHAUSTED          — `--budget` ran out before `--until` was
//                               reached (or a single dispatch in the
//                               loop failed).
//   INVALID_UNTIL_STATE       — `--until=<value>` is not a valid
//                               TicketState.
//   INVALID_BUDGET            — `--budget=<value>` is not a non-negative
//                               integer.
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
  isTicketState,
  roleForState,
  TICKET_STATES,
  type TicketState,
} from "../../state-machine.ts";
import { dispatchUnderLock, makeEventIdGenerator } from "./dispatch.ts";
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

function parseUntilFlag(
  args: VerbArgs,
): { until: TicketState | null; refusal: { code: string; message: string } | null } {
  const raw = args.flags["until"];
  if (raw === undefined) return { until: null, refusal: null };
  if (typeof raw !== "string" || raw.length === 0) {
    return {
      until: null,
      refusal: {
        code: "INVALID_UNTIL_STATE",
        message: `--until requires a non-empty state value; valid values: ${TICKET_STATES.join(", ")}`,
      },
    };
  }
  if (!isTicketState(raw)) {
    return {
      until: null,
      refusal: {
        code: "INVALID_UNTIL_STATE",
        message: `--until='${raw}' is not a valid TicketState; valid values: ${TICKET_STATES.join(", ")}`,
      },
    };
  }
  return { until: raw, refusal: null };
}

function parseBudgetFlag(
  args: VerbArgs,
): { budget: number | null; refusal: { code: string; message: string } | null } {
  const raw = args.flags["budget"];
  if (raw === undefined) return { budget: null, refusal: null };
  if (typeof raw !== "string" || raw.length === 0) {
    return {
      budget: null,
      refusal: {
        code: "INVALID_BUDGET",
        message: "--budget requires a non-negative integer (default: 9 = one full happy-path chain T02..T28)",
      },
    };
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    return {
      budget: null,
      refusal: {
        code: "INVALID_BUDGET",
        message: `--budget='${raw}' is not a non-negative integer`,
      },
    };
  }
  return { budget: n, refusal: null };
}

function gateDirections(state: TicketState): string {
  switch (state) {
    case "spec-awaiting-human":
      return "approving / requesting changes / rejecting the refined specification (T08/T09/T10)";
    case "awaiting-human-decision":
      return "recording the ship / iterate / kill / scope-change decision (T24/T25/T26/T27)";
    case "ready-to-merge":
      return "running the Merge Sub-agent: invoke `dsf dispatch <NN>` after CI / review / verification are green; the merge gate is not a human gate in Phase 1 (T28 / T29)";
    default:
      return "(unknown)";
  }
}

interface LoopOutcome {
  exitCode: number;
  budgetRemaining: number;
  finalState: TicketState;
  // The last transition the loop observed, for the summary line.
  lastTransition: { transitionId: string; fromState: string; toState: string } | null;
  // The first refusal the loop observed (if any). The verb's final
  // exit code and message reference it.
  refusal: { refusalCode: string; message: string } | null;
}

async function runDispatchOnce(args: {
  args: VerbArgs;
  ticketPath: string;
  feature: string;
  cwd: string;
  maxWallclockMs: number | null;
}): Promise<{
  applied: { transitionId: string; fromState: string; toState: string; eventId: string } | null;
  refused: { refusalCode: string; message: string } | null;
  timedOut: boolean;
}> {
  const dispatchPromise = dispatchUnderLock({
    ticketPath: args.ticketPath,
    feature: args.feature,
    cwd: args.cwd,
    generateEventId: makeEventIdGenerator(),
  });

  let timeoutHandle: NodeJS.Timeout | null = null;
  let timedOut = false;
  const wallclockMs = args.maxWallclockMs;
  const dispatchOutcome = await (wallclockMs !== null
    ? Promise.race([
        dispatchPromise,
        new Promise<null>((resolve) => {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            resolve(null);
          }, wallclockMs);
        }),
      ])
    : dispatchPromise);
  if (timeoutHandle !== null) {
    clearTimeout(timeoutHandle);
  }

  if (timedOut || dispatchOutcome === null) {
    return { applied: null, refused: null, timedOut: true };
  }

  if (dispatchOutcome.kind === "applied") {
    return {
      applied: {
        transitionId: dispatchOutcome.transitionId,
        fromState: dispatchOutcome.fromState,
        toState: dispatchOutcome.toState,
        eventId: dispatchOutcome.event.event_id,
      },
      refused: null,
      timedOut: false,
    };
  }

  return {
    applied: null,
    refused: {
      refusalCode: dispatchOutcome.refusalCode,
      message: dispatchOutcome.message,
    },
    timedOut: false,
  };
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
        "usage: dsf drive <NN> [--feature=<slug>] [--until=<state>] [--budget=<N>] [--on-gate=<pause|report|skip>] [--dry-run] [--max-wallclock=<duration>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0 ? featureFlag : null;

  const untilParsed = parseUntilFlag(args);
  if (untilParsed.refusal !== null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: untilParsed.refusal.code,
      message: untilParsed.refusal.message,
    });
    return 1;
  }
  const budgetParsed = parseBudgetFlag(args);
  if (budgetParsed.refusal !== null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: budgetParsed.refusal.code,
      message: budgetParsed.refusal.message,
    });
    return 1;
  }
  const until: TicketState | null = untilParsed.until;
  // Default budget is generous (9) — a single happy-path chain T02..T28 is
  // 9 dispatches. Callers who want a tight cap pass --budget explicitly.
  const budget: number = budgetParsed.budget ?? 9;
  const onGate = parseOnGate(args.flags["on-gate"]);
  const dryRun = args.flags["dry-run"] === true;
  const maxWallclockMs = parseMaxWallclockMs(args.flags["max-wallclock"]);

  // --budget=0 is a misconfiguration: it means "do no work and refuse".
  // Refuse early so the caller notices before any dispatch runs.
  if (budget === 0) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "BUDGET_EXHAUSTED",
      message: "--budget=0 means no dispatches are allowed; pass --budget>=1 (default 9)",
    });
    return 1;
  }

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

  // --until=current-state is a no-op: print a friendly summary, write
  // nothing to the audit log, exit 0. Lets cron scripts assert
  // "the ticket is at least at <state>" without forcing a dispatch.
  const initialContent = await readFile(lookup.entry.absolutePath, "utf8");
  const initialTicket = parseTicketContent(lookup.entry.absolutePath, initialContent);
  const initialState = initialTicket.status;
  if (until !== null && until === initialState) {
    args.stdout.write(
      JSON.stringify({
        kind: "already_at_until_state",
        state: initialState,
        transitions: 0,
      }) + "\n",
    );
    return 0;
  }

  // --dry-run: predict the first step without running anything.
  if (dryRun) {
    const predictedRole = roleForState(initialState);
    if (predictedRole === null) {
      // needs-info / wontfix / blocked — nothing to dispatch.
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_NOT_RESUMABLE",
        message:
          `ticket is in state '${initialState}'; no Sub-agent dispatch lands from this state`,
      });
      return 1;
    }
    args.stdout.write(
      JSON.stringify({
        kind: "dry_run",
        role: predictedRole,
        from_state: initialState,
        ticket_id: lookup.entry.relativePath,
      }) + "\n",
    );
    return 0;
  }

  // Run the loop. Each iteration: classify current state, decide whether
  // to dispatch or stop. The loop body mirrors `dsf tick`'s one-step
  // behaviour plus a budget / until check.
  let budgetRemaining = budget;
  let lastTransition: LoopOutcome["lastTransition"] = null;
  let loopRefusal: LoopOutcome["refusal"] = null;
  let finalState: TicketState = initialState;
  let pendingGateState: TicketState | null = null;

  while (budgetRemaining > 0) {
    // Re-read the ticket: the previous dispatch's writeTicketAtomically
    // may have changed the state.
    const content = await readFile(lookup.entry.absolutePath, "utf8");
    const ticket = parseTicketContent(lookup.entry.absolutePath, content);
    const state = ticket.status;
    finalState = state;

    // --until satisfied: a previous dispatch landed us here.
    if (until !== null && state === until) {
      args.stdout.write(
        JSON.stringify({
          kind: "reached_until_state",
          state,
          transitions: budget - budgetRemaining,
        }) + "\n",
      );
      return 0;
    }

    // Terminal state: nothing to drive.
    if (isTerminalState(state)) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_TERMINAL",
        message: `ticket is in terminal state '${state}'; nothing to drive`,
      });
      return 1;
    }

    // Human-gate state: --on-gate controls the verb's response. We
    // remember the gate state so the loop's exit summary can reference
    // it. The verb exits 0 (a gate is not an error) on pause / skip /
    // report.
    if ((HUMAN_GATE_STATES as readonly string[]).includes(state)) {
      pendingGateState = state;
      if (onGate === "report") {
        args.stdout.write(
          JSON.stringify({
            kind: "awaiting_human_decision",
            state,
            gate: gateDirections(state),
            next_command:
              `dsf answer-gate ${nn} --decision=<decision>` +
              (feature !== null ? ` --feature=${feature}` : ""),
          }) + "\n",
        );
      }
      // pause / skip produce no stdout, just exit 0.
      return 0;
    }

    const role = roleForState(state);
    if (role === null) {
      // needs-info / wontfix: no Sub-agent runs from these states.
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_NOT_RESUMABLE",
        message:
          `ticket is in state '${state}'; no Sub-agent dispatch lands from this ` +
          "state (needs-info and wontfix have no Phase 1 Sub-agent to run).",
      });
      return 1;
    }

    // Dispatch under the per-ticket flock. Each dispatch owns the
    // checkpointer's thread record; a SIGKILL mid-loop leaves the
    // partial run on disk and the next `dsf drive` resumes the same
    // thread.
    const dispatchResult = await runDispatchOnce({
      args,
      ticketPath: lookup.entry.absolutePath,
      feature: lookup.entry.feature,
      cwd: args.cwd,
      maxWallclockMs,
    });

    if (dispatchResult.timedOut) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_TIMEOUT",
        message:
          `dsf drive stopped after ${maxWallclockMs ?? 0}ms on ticket '${nn}' (transition ${budget - budgetRemaining + 1}/${budget}). ` +
          "The dispatch was abandoned; the Sqlite checkpointer persists the partial " +
          "run so the next `dsf drive` against the same ticket resumes the same thread.",
      });
      return 1;
    }

    if (dispatchResult.refused !== null) {
      loopRefusal = dispatchResult.refused;
      // A single dispatch in the loop failed: stop, surface the
      // refusal. The audit log carries the in-flight transitions and
      // the rejection event so a follow-up tick / hand-driven verb
      // can pick up where we left off.
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "BUDGET_EXHAUSTED",
        message:
          `dsf drive --until=${until ?? "<none>"} stopped after ` +
          `${budget - budgetRemaining} dispatch(es); the last call returned ` +
          `'${loopRefusal.refusalCode}': ${loopRefusal.message}`,
      });
      return 1;
    }

    if (dispatchResult.applied !== null) {
      lastTransition = {
        transitionId: dispatchResult.applied.transitionId,
        fromState: dispatchResult.applied.fromState,
        toState: dispatchResult.applied.toState,
      };
      // Emit the same line-delimited JSON summary `dsf dispatch` writes
      // on a successful dispatch.
      args.stdout.write(
        JSON.stringify({
          kind: "transition",
          transition_id: dispatchResult.applied.transitionId,
          from_state: dispatchResult.applied.fromState,
          to_state: dispatchResult.applied.toState,
          event_id: dispatchResult.applied.eventId,
        }) + "\n",
      );
    }

    budgetRemaining -= 1;

    // Post-dispatch: re-read and check if the dispatch landed us at
    // the named --until state. Done inside the loop (not at the top)
    // because the dispatch that PRODUCED the until-state is itself
    // a budget-consumed step; we want to recognize the success and
    // stop before the next iteration's while-check exits silently.
    if (until !== null) {
      const afterContent = await readFile(lookup.entry.absolutePath, "utf8");
      const afterTicket = parseTicketContent(lookup.entry.absolutePath, afterContent);
      if (afterTicket.status === until) {
        args.stdout.write(
          JSON.stringify({
            kind: "reached_until_state",
            state: afterTicket.status,
            transitions: budget - budgetRemaining,
          }) + "\n",
        );
        return 0;
      }
    }
  }

  // Budget exhausted. The loop did not reach the named --until state.
  // Re-read the ticket to surface the final state in the refusal.
  if (until !== null) {
    const finalContent = await readFile(lookup.entry.absolutePath, "utf8");
    const finalTicket = parseTicketContent(lookup.entry.absolutePath, finalContent);
    finalState = finalTicket.status;
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "BUDGET_EXHAUSTED",
      message:
        `dsf drive --until=${until} --budget=${budget} ran out of budget at ` +
        `state '${finalState}' (${budget - budgetRemaining} dispatch(es) fired). ` +
        `Raise --budget or run another drive to continue.`,
    });
    return 1;
  }

  // No --until was named. Default-budget-only exhaustion: every
  // dispatch succeeded and the budget simply ran out. Surface a
  // friendly summary rather than a refusal.
  args.stdout.write(
    JSON.stringify({
      kind: "budget_exhausted_no_until",
      state: finalState,
      transitions: budget,
      last_transition: lastTransition,
    }) + "\n",
  );
  return 0;
};
