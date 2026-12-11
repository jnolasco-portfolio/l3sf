// Tests for the `l3sf answer-gate` interactive decision menu (ticket 19).
//
// The menu UX is the verb's `--decision`-free entry path: when the user
// runs `l3sf answer-gate <NN>` without `--decision`, the verb renders a
// numbered menu of the legal decisions for the ticket's current state
// (filtered from `HUMAN_GATE_DECISIONS` via `routeFor`) and lets the
// human pick one.
//
// The menu logic is extracted into a pure helper
// (`provideDecisionViaMenu`) so tests don't need to spawn the CLI binary
// or fake a TTY — they inject a `readLine` callback that returns the
// next user input line (or `null` on EOF) and inspect what the helper
// wrote to stdout / stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";

import {
  provideDecisionViaMenu,
  type AnswerGateMenuOptions,
} from "../../../lib/engine/verbs/answer-gate-menu.ts";

function capturingStream(): { stream: Writable; text: () => string } {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      cb();
    },
  });
  return { stream, text: () => Buffer.concat(chunks).toString("utf8") };
}

function buildOptions(overrides: Partial<AnswerGateMenuOptions> = {}): AnswerGateMenuOptions {
  const out = capturingStream();
  const err = capturingStream();
  return {
    state: "spec-awaiting-human",
    isTTY: true,
    stdout: out.stream,
    stderr: err.stream,
    ...overrides,
    // ensure readLine default if not overridden
    readLine: overrides.readLine ?? (async () => null),
  };
}

test("answer-gate-menu: TTY path renders a numbered menu of legal decisions for the current state", async () => {
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "spec-awaiting-human",
    isTTY: true,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => "1",
  });
  assert.equal(decision, "approve_refinement");

  const text = out.text();
  // Header.
  assert.match(text, /spec-awaiting-human/, `must include the current state: ${text}`);
  // Three legal decisions for spec-awaiting-human.
  assert.match(text, /1\..*approve_refinement/, `row 1 must be approve_refinement: ${text}`);
  assert.match(text, /2\..*request_changes/, `row 2 must be request_changes: ${text}`);
  assert.match(text, /3\..*reject/, `row 3 must be reject: ${text}`);
  // No awaiting-human-decision decisions.
  assert.doesNotMatch(text, /ship/, `must not include ship (wrong state): ${text}`);
  assert.doesNotMatch(text, /kill/, `must not include kill (wrong state): ${text}`);
});

test("answer-gate-menu: TTY path returns the decision the human picked by number", async () => {
  const inputs = ["2", "2"]; // First invalid (out of range), second accepted
  let i = 0;
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "spec-awaiting-human",
    isTTY: true,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => inputs[i++] ?? null,
  });
  assert.equal(decision, "request_changes");
});

test("answer-gate-menu: TTY path returns null on EOF (Ctrl-D / stdin closed)", async () => {
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "spec-awaiting-human",
    isTTY: true,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => null, // EOF immediately
  });
  assert.equal(decision, null);
  // The "no decision selected" message goes to stderr so it's visible
  // when a human accidentally closes stdin.
  assert.match(err.text(), /no decision selected|EOF/i);
});

test("answer-gate-menu: TTY path surfaces an out-of-range selection via stderr and re-prompts", async () => {
  const inputs = ["99", "3"]; // 99 is out of range; 3 is reject
  let i = 0;
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "spec-awaiting-human",
    isTTY: true,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => inputs[i++] ?? null,
  });
  assert.equal(decision, "reject");
  assert.match(err.text(), /out of range|invalid choice/i);
});

test("answer-gate-menu: TTY path surfaces a non-numeric selection via stderr and re-prompts", async () => {
  const inputs = ["approve_refinement", "1"]; // first is non-numeric; 1 is approve_refinement
  let i = 0;
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "spec-awaiting-human",
    isTTY: true,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => inputs[i++] ?? null,
  });
  assert.equal(decision, "approve_refinement");
  assert.match(err.text(), /not a number|invalid choice/i);
});

test("answer-gate-menu: non-TTY path prints legal decisions to stdout and returns null", async () => {
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "awaiting-human-decision",
    isTTY: false,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => "1", // would-be input is ignored
  });
  assert.equal(decision, null);
  // The non-TTY path lists every legal decision, one per line. For
  // awaiting-human-decision the full menu is: ship, iterate, kill,
  // approve_scope_change, roll_back, request_changes, free_form_decision.
  const text = out.text();
  for (const d of [
    "ship",
    "iterate",
    "kill",
    "approve_scope_change",
    "roll_back",
    "request_changes",
    "free_form_decision",
  ]) {
    assert.match(text, new RegExp(d), `non-TTY menu must include ${d}: ${text}`);
  }
  // The non-TTY path never writes to stderr.
  assert.equal(err.text(), "");
});

test("answer-gate-menu: menu auto-filters by current state (ready-to-implement has no legal decisions)", async () => {
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "ready-to-implement",
    isTTY: false,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => "1",
  });
  // ready-to-implement is not a human-gate state, so there are no
  // legal decisions; the menu is empty and the helper returns null.
  assert.equal(decision, null);
  const text = out.text();
  // No decision rows for this state — the header is still printed so
  // the human can see the menu is intentionally empty.
  assert.match(text, /ready-to-implement/);
  assert.doesNotMatch(text, /approve_refinement/);
  assert.doesNotMatch(text, /ship/);
});

test("answer-gate-menu: TTY path for awaiting-human-decision surfaces T26/T24/T27 destinations", async () => {
  // Each row must include the destination state so the human can pick
  // without consulting external docs. The menu's row order mirrors
  // DECISION_ROUTES' declaration order; the assertion is on the
  // rendered menu (each decision's destination), not on a specific
  // row number.
  const out = capturingStream();
  const err = capturingStream();
  const decision = await provideDecisionViaMenu({
    state: "awaiting-human-decision",
    isTTY: true,
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => "1",
  });
  // Row 1 for awaiting-human-decision is `request_changes` (T24) per
  // DECISION_ROUTES' declaration order.
  assert.equal(decision, "request_changes");
  const text = out.text();
  // ship → ready-to-merge (T26); iterate / roll_back / request_changes /
  // free_form_decision → ready-to-implement (T24); kill → wontfix (T27);
  // approve_scope_change → ready-to-spec (T25).
  assert.match(text, /ship.*ready-to-merge|ship.*→.*ready-to-merge/, `ship must show T26 target: ${text}`);
  assert.match(text, /iterate.*ready-to-implement|iterate.*→.*ready-to-implement/, `iterate must show T24 target: ${text}`);
  assert.match(text, /kill.*wontfix|kill.*→.*wontfix/, `kill must show T27 target: ${text}`);
  assert.match(text, /approve_scope_change.*ready-to-spec|approve_scope_change.*→.*ready-to-spec/, `approve_scope_change must show T25 target: ${text}`);
});

test("answer-gate-menu: each decision row surfaces its one-line description", async () => {
  const out = capturingStream();
  const err = capturingStream();
  await provideDecisionViaMenu({
    state: "spec-awaiting-human",
    isTTY: false, // non-TTY prints the menu so we can grep descriptions
    stdout: out.stream,
    stderr: err.stream,
    readLine: async () => "1",
  });
  const text = out.text();
  // Spot-check descriptions from HUMAN_GATE_DECISION_DESCRIPTIONS.
  assert.match(text, /approve the spec as written/);
  assert.match(text, /ask the spec author for revisions/);
  assert.match(text, /reject the proposal/);
});