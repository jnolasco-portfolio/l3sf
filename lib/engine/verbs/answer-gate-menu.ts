// `l3sf answer-gate` interactive decision menu (ticket 19).
//
// When `l3sf answer-gate <NN>` runs WITHOUT `--decision`, this module
// renders a schema-driven numbered menu of the legal decisions for the
// ticket's current state (filtered from `HUMAN_GATE_DECISIONS` via the
// same `DECISION_ROUTES` table the verb uses) and lets the human pick
// one. Each row shows `<decision> → <target_state>` plus the
// one-line description from `HUMAN_GATE_DECISION_DESCRIPTIONS`.
//
// Two entry points:
//
//   - TTY (`process.stdin.isTTY === true`): writes the menu to stdout,
//     reads one line at a time via the injected `readLine` callback
//     (production wires `node:readline`'s `question`; tests inject a
//     literal return). Invalid input re-prompts; EOF / null returns
//     `null` so the verb can exit 1 with a clear "no decision selected"
//     message and NO `rejection` audit event.
//
//   - non-TTY (no TTY): writes the menu to stdout and returns `null`
//     immediately. The verb exits 1 with `NO_DECISION_NON_INTERACTIVE`
//     so the human can re-run with `--decision=<X>`. No `rejection`
//     audit event on this path either.
//
// The picked decision string is validated through `parseDecision` so
// an out-of-menu selection exits 1 with `INVALID_DECISION_FOR_STATE`
// (the verb's existing refusal code path).
//
// Pure helper — no I/O of its own. Tests inject stdout / stderr /
// readLine so the seam is verifiable without spawning the CLI binary.
import {
  HUMAN_GATE_DECISION_DESCRIPTIONS,
  isHumanGateDecision,
  type HumanGateDecision,
} from "../../refine-analysis.ts";
import type { TicketState } from "../../state-machine.ts";

/** Minimal duck-typed stream shape the menu writes to. Both
 *  `node:stream.Writable` (production, captured in tests) and the
 *  `WritableStream` shape the verb's `args.stdout` exposes satisfy
 *  this — the menu only ever calls `.write(string)`. */
export interface MenuWritable {
  write(chunk: string): boolean | void;
}

/** Per-state decision vocabulary. Mirrors the table in
 *  `lib/engine/verbs/answer-gate.ts` (`DECISION_ROUTES`) so the menu
 *  renders exactly the same set of legal decisions the verb's locked
 *  execution path would accept. Kept local to this module so the menu
 *  helper has no compile-time dependency on the verb. */
const DECISION_ROUTES: ReadonlyArray<{
  decision: HumanGateDecision;
  from: TicketState;
  to: TicketState;
}> = [
  { decision: "approve_refinement", from: "spec-awaiting-human", to: "ready-to-implement" },
  { decision: "request_changes", from: "spec-awaiting-human", to: "ready-to-spec" },
  { decision: "request_changes", from: "awaiting-human-decision", to: "ready-to-implement" },
  { decision: "reject", from: "spec-awaiting-human", to: "wontfix" },
  { decision: "approve_scope_change", from: "awaiting-human-decision", to: "ready-to-spec" },
  { decision: "roll_back", from: "awaiting-human-decision", to: "ready-to-implement" },
  { decision: "ship", from: "awaiting-human-decision", to: "ready-to-merge" },
  { decision: "iterate", from: "awaiting-human-decision", to: "ready-to-implement" },
  { decision: "kill", from: "awaiting-human-decision", to: "wontfix" },
  { decision: "free_form_decision", from: "awaiting-human-decision", to: "ready-to-implement" },
];

/** The options the verb passes when invoking the menu. */
export interface AnswerGateMenuOptions {
  readonly state: TicketState;
  readonly isTTY: boolean;
  readonly stdout: MenuWritable;
  readonly stderr: MenuWritable;
  /** Reads the next line of user input; returns null on EOF / Ctrl-D.
   *  Production wires `node:readline`'s `question`; tests inject a
   *  literal return value. The menu consumes exactly one line per
   *  selection attempt — invalid input re-prompts with another read. */
  readonly readLine: () => Promise<string | null>;
}

/** A menu row: 1-indexed selection number, the decision string, the
 *  target state, and the one-line description. */
interface MenuRow {
  readonly number: number;
  readonly decision: HumanGateDecision;
  readonly toState: TicketState;
  readonly description: string;
}

/** Compute the legal menu rows for the current state. Stable order:
 *  ascending decision name then to-state — gives deterministic menus
 *  across runs so audit / golden-file tests are stable. */
export function menuRowsFor(state: TicketState): readonly MenuRow[] {
  const rows: MenuRow[] = [];
  for (const route of DECISION_ROUTES) {
    if (route.from !== state) continue;
    rows.push({
      number: rows.length + 1,
      decision: route.decision,
      toState: route.to,
      description: HUMAN_GATE_DECISION_DESCRIPTIONS[route.decision],
    });
  }
  return rows;
}

function writeMenuTo(stdout: MenuWritable, state: TicketState, rows: readonly MenuRow[]): void {
  stdout.write(
    `Ticket is at '${state}'. Pick a decision by number (or re-run with --decision=<X>):\n`,
  );
  for (const row of rows) {
    stdout.write(
      `  ${row.number}. ${row.decision} → ${row.toState} — ${row.description}\n`,
    );
  }
  stdout.write("> ");
}

/** The menu's entry point. Returns the chosen `HumanGateDecision` on
 *  success, or `null` if the human declined (EOF, non-TTY, empty
 *  menu). The caller branches on the result:
 *
 *    `decision === null`         → exit 1 with NO_DECISION_NON_INTERACTIVE / NO_DECISION_EOF
 *    `decision is HumanGateDecision` → feed into the verb's existing parseDecision / locked path
 */
export async function provideDecisionViaMenu(
  options: AnswerGateMenuOptions,
): Promise<HumanGateDecision | null> {
  const rows = menuRowsFor(options.state);

  // Empty menu (state has no legal decisions) — both TTY and non-TTY
  // paths return null so the caller exits 1 with a clear message.
  if (rows.length === 0) {
    writeMenuTo(options.stdout, options.state, rows);
    if (!options.isTTY) return null;
    options.stderr.write(
      `No legal decisions for state '${options.state}'; the menu is empty.\n`,
    );
    return null;
  }

  writeMenuTo(options.stdout, options.state, rows);

  // Non-TTY path: render the menu, then return null so the verb can
  // exit 1 with NO_DECISION_NON_INTERACTIVE. No readLine attempts.
  if (!options.isTTY) return null;

  // TTY path: prompt in a loop until the human picks a valid row or
  // signals EOF. Each invalid input is surfaced to stderr so the
  // human can see why their last attempt was rejected.
  while (true) {
    const line = await options.readLine();
    if (line === null) {
      options.stderr.write(
        `no decision selected (stdin closed / EOF); refusing to record a human-gate transition.\n`,
      );
      return null;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      options.stderr.write("selection is empty; pick a number from the menu.\n");
      options.stdout.write("> ");
      continue;
    }
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < 1 || n > rows.length) {
      options.stderr.write(
        trimmed === String(n)
          ? `selection ${trimmed} is out of range (1..${rows.length}).\n`
          : `'${trimmed}' is not a number; pick a number from 1..${rows.length}.\n`,
      );
      options.stdout.write("> ");
      continue;
    }
    const picked = rows[n - 1];
    if (picked === undefined || !isHumanGateDecision(picked.decision)) {
      options.stderr.write(
        `internal menu inconsistency: row ${n} did not resolve to a valid decision.\n`,
      );
      return null;
    }
    return picked.decision;
  }
}