#!/usr/bin/env node
// Mock `opencode` binary for the dispatch verb's replay test (ticket 03).
// Reads a canned envelope from `DSF_REPLAY_ENVELOPE` (a path to a JSON file),
// wraps it in `<agent_result>...</agent_result>` tags on stdout, and exits 0.
// Ignores the argv shape `opencode run --agent dsf-<role> --prompt <rendered>`
// because the dispatch primitive's wire format is opaque to the worker —
// only the envelope on stdout matters.
//
// Optional behavior knobs (env vars):
//   DSF_REPLAY_ENVELOPE     — path to a JSON file with the envelope to emit
//                             (required; the script exits 2 if missing).
//   DSF_REPLAY_EXIT_CODE    — override the exit code (default 0).
//   DSF_REPLAY_STDERR       — text to write to stderr before exiting (optional).
//   DSF_REPLAY_DELAY_MS     — sleep this long before writing (useful only for
//                             idle-timeout tests; default 0).
import { readFileSync } from "node:fs";

const envelopePath = process.env["DSF_REPLAY_ENVELOPE"];
if (envelopePath === undefined || envelopePath.trim().length === 0) {
  process.stderr.write(
    "mock opencode: DSF_REPLAY_ENVELOPE must point to a JSON file with the envelope to emit\n",
  );
  process.exit(2);
}

const delayMsRaw = process.env["DSF_REPLAY_DELAY_MS"];
const delay =
  delayMsRaw !== undefined && delayMsRaw !== ""
    ? Number.parseInt(delayMsRaw, 10)
    : 0;

const envelope = readFileSync(envelopePath, "utf8").trim();

const flush = () => {
  process.stdout.write(`<agent_result>${envelope}</agent_result>`);
  const stderrRaw = process.env["DSF_REPLAY_STDERR"];
  if (stderrRaw !== undefined && stderrRaw.length > 0) {
    process.stderr.write(stderrRaw);
  }
};

const exitCodeRaw = process.env["DSF_REPLAY_EXIT_CODE"];
const exitCode =
  exitCodeRaw !== undefined && exitCodeRaw !== ""
    ? Number.parseInt(exitCodeRaw, 10)
    : 0;

if (Number.isFinite(delay) && delay > 0) {
  setTimeout(() => {
    flush();
    process.exit(Number.isFinite(exitCode) ? exitCode : 0);
  }, delay);
} else {
  flush();
  process.exit(Number.isFinite(exitCode) ? exitCode : 0);
}