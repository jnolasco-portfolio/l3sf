#!/usr/bin/env node
// Mock `opencode` binary for the replay tests (tickets 03 and 05). Reads canned
// envelopes and wraps them in `<agent_result>...</agent_result>` tags on stdout.
// Ignores the argv shape `opencode run --agent l3sf-<role> --prompt <rendered>`
// because the dispatch primitive's wire format is opaque to the worker — only
// the envelope on stdout matters.
//
// Two modes (mutually exclusive; REPLAY_SCRIPT wins if both are set):
//   REPLAY_SCRIPT=<path to JSON array>  — sequential replay. Each invocation
//     emits the next envelope from the array, persisting the cursor in a
//     `<script>.state` file next to the array so `l3sf dispatch` calls make
//     progress across separate subprocesses. `human_gate` entries are skipped:
//     those envelopes answer `l3sf answer-gate`, never a dispatched worker, so
//     the two human-gate transitions in a happy-path script do not consume a
//     dispatch. The state file holds the *next index to scan from* (the
//     persisted cursor already advances past skipped gate entries).
//   L3SF_REPLAY_ENVELOPE=<path to JSON>  — single-shot: emit exactly this
//     envelope (legacy mode used by the intake/resume verb tests).
//
// Optional behavior knobs (env vars, both modes):
//   L3SF_REPLAY_EXIT_CODE    — override the exit code (default 0).
//   L3SF_REPLAY_STDERR       — text to write to stderr before exiting (optional).
//   L3SF_REPLAY_DELAY_MS     — sleep this long before writing (useful only for
//                             idle-timeout tests; default 0).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const knobs = {
  delay:
    Number.parseInt(process.env["L3SF_REPLAY_DELAY_MS"] ?? "", 10) || 0,
  exitCode:
    Number.parseInt(process.env["L3SF_REPLAY_EXIT_CODE"] ?? "", 10) || 0,
  stderr: process.env["L3SF_REPLAY_STDERR"] ?? "",
};

const flush = (envelope) => {
  process.stdout.write(`<agent_result>${envelope}</agent_result>`);
  if (knobs.stderr.length > 0) process.stderr.write(knobs.stderr);
};

// Emit after the optional delay, matching the legacy non-blocking behavior.
const emit = (envelope) => {
  if (knobs.delay > 0) {
    setTimeout(() => {
      flush(envelope);
      process.exit(knobs.exitCode);
    }, knobs.delay);
  } else {
    flush(envelope);
    process.exit(knobs.exitCode);
  }
};

const scriptPath = process.env["REPLAY_SCRIPT"];
if (scriptPath !== undefined && scriptPath.trim().length > 0) {
  let script;
  try {
    script = JSON.parse(readFileSync(scriptPath, "utf8"));
  } catch (err) {
    process.stderr.write(
      `mock opencode: REPLAY_SCRIPT '${scriptPath}' is not a readable JSON array: ${
        err instanceof Error ? err.message : String(err)
      }\n`,
    );
    process.exit(2);
  }
  if (!Array.isArray(script)) {
    process.stderr.write(
      `mock opencode: REPLAY_SCRIPT '${scriptPath}' must be a JSON array of envelopes\n`,
    );
    process.exit(2);
  }

  const statePath = `${scriptPath}.state`;
  let cursor = 0;
  if (existsSync(statePath)) {
    const parsed = Number.parseInt(readFileSync(statePath, "utf8"), 10);
    if (Number.isFinite(parsed) && parsed >= 0) cursor = parsed;
  }

  const isDispatchable = (entry) =>
    typeof entry === "object" &&
    entry !== null &&
    entry.kind !== "human_gate";

  let next = -1;
  for (let i = cursor; i < script.length; i += 1) {
    if (isDispatchable(script[i])) {
      next = i;
      break;
    }
  }

  if (next < 0) {
    process.stderr.write(
      `mock opencode: REPLAY_SCRIPT '${scriptPath}' is exhausted (cursor ${cursor} of ${script.length}) — no further dispatchable envelopes\n`,
    );
    process.exit(2);
  }

  // Persist the cursor past this envelope before emitting so a crash never
  // replays it twice under the per-ticket flock.
  writeFileSync(statePath, String(next + 1));
  emit(JSON.stringify(script[next]));
}

const envelopePath = process.env["L3SF_REPLAY_ENVELOPE"];
if (envelopePath === undefined || envelopePath.trim().length === 0) {
  process.stderr.write(
    "mock opencode: set REPLAY_SCRIPT (sequential replay) or L3SF_REPLAY_ENVELOPE (single shot) to a JSON file of envelopes\n",
  );
  process.exit(2);
}

const envelope = readFileSync(envelopePath, "utf8").trim();
emit(envelope);