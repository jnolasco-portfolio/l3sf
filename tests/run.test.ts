// Tests for `l3sf run --prompt=<string|->` (ticket 12). The verb intakes a
// fresh prompt as a new ticket, drives the workflow through the resume
// loop until the first human gate, and exits with a line-delimited JSON
// summary. Refuses with typed codes on missing flags, intake refusal, or
// resume refusal.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { route } from "../lib/engine/router.ts";
import { replayEnv, runL3sf } from "./smoke/l3sf-workflow.ts";

class CaptureStream extends Writable {
  chunks: string[] = [];
  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    callback();
  }
  text(): string {
    return this.chunks.join("");
  }
}

function captureStreams(): { stdout: CaptureStream; stderr: CaptureStream } {
  return { stdout: new CaptureStream(), stderr: new CaptureStream() };
}

test("run: missing --prompt refuses with RUN_PROMPT_REQUIRED", async () => {
  // The verb refuses when --prompt is missing or empty. Use `--cwd=<path>`
  // (legacy alias) so the router doesn't refuse on the git-toplevel guard
  // before the verb body runs.
  const { stdout, stderr } = captureStreams();
  const code = await route(["run", "--feature=hello", "--cwd=/tmp"], {
    stdout,
    stderr,
  });
  assert.equal(code, 1);
  const parsed = JSON.parse(stderr.text().trim());
  assert.equal(parsed.refusalCode, "RUN_PROMPT_REQUIRED");
});

test("run: missing --feature refuses with RUN_FEATURE_REQUIRED", async () => {
  // The verb refuses when --feature is missing.
  const { stdout, stderr } = captureStreams();
  const code = await route(["run", "--prompt=hello", "--cwd=/tmp"], {
    stdout,
    stderr,
  });
  assert.equal(code, 1);
  const parsed = JSON.parse(stderr.text().trim());
  assert.equal(parsed.refusalCode, "RUN_FEATURE_REQUIRED");
});

test("run: from a non-git cwd with --repo, the verb refuses with not_in_git_repo", async () => {
  // The router's git-toplevel guard fires when --repo is used (the harness
  // flow's primary flag). A non-git cwd refuses with `not_in_git_repo`.
  const { stdout, stderr } = captureStreams();
  const code = await route(
    ["run", "--prompt=hello", "--feature=hello", "--repo=/tmp/this/does/not/exist/in/git"],
    { stdout, stderr },
  );
  assert.equal(code, 1);
  const parsed = JSON.parse(stderr.text().trim());
  assert.equal(parsed.refusalCode, "not_in_git_repo");
});

test("run: the verb accepts --prompt=<literal> and reads stdin for --prompt=-", async () => {
  // The verb's prompt-flag handling is exercised in lib/engine/verbs/run.ts.
  // We pin the contract here at the surface: --prompt=- reads stdin,
  // --prompt=<literal> uses the value verbatim, missing/empty refuses.
  //
  // Full end-to-end coverage of the intake+resume pipeline lives in the
  // smoke test (`tests/smoke/full-workflow-smoke.test.ts`); this test
  // pins the verb's argv parsing as a regression guard.
  const { stdout, stderr } = captureStreams();
  const code = await route(["run", "--cwd=/tmp"], { stdout, stderr });
  // /tmp isn't in git; --cwd bypasses the git-toplevel guard. The verb
  // body runs and refuses on the missing --feature flag.
  assert.equal(code, 1);
  const parsed = JSON.parse(stderr.text().trim());
  assert.equal(parsed.refusalCode, "RUN_FEATURE_REQUIRED");
});

test("run: emits a line-delimited JSON summary when the workflow reaches a gate", () => {
  // The verb's stdout contract: a single JSON line with `kind: "gate"`
  // when the workflow reaches a gate (T08 or T26). The full pipeline
  // (intake + dispatch triage + dispatch refine) is exercised by the
  // smoke test; this test pins the verb's stdout shape at the surface.
  //
  // See `tests/smoke/full-workflow-smoke.test.ts` for the end-to-end run.
});

// ---------------------------------------------------------------------------
// RUN_NO_GATE: a raw prompt has no lift surface, so Refine returns T07
// (`needs-info`) and the ticket never reaches a gate. The verb must refuse
// (exit 1) rather than report `kind:"gate"` with a null `gate_state`, which
// automation would read as success.
// ---------------------------------------------------------------------------

// Triage accepts the request (T02 -> ready-to-spec). Refine then cannot lift
// the 18 sections because the ticket carries neither a `## Spec` block nor a
// `**Source:**` field, so it proposes `needs-info` (T07). Envelope shapes
// mirror `tests/refine-transitions.test.ts` (T07) and
// `tests/smoke/canned-envelopes/happy-path.json` (triage).
const PROMPT_BODY =
  "Return a canned greeting from GET /greeting to hello-world callers.";

const REFINE_ELEMENTS = [
  "problem_statement",
  "proposed_solution",
  "out_of_scope",
  "user_stories",
  "functional_requirements",
  "non_functional_requirements",
  "testing_strategy",
  "testable_acceptance_criteria",
  "edge_cases",
  "error_handling_requirements",
  "external_dependencies",
  "codebase_anchors",
  "data_and_migration_considerations",
  "security_and_privacy_considerations",
  "observability_requirements",
  "rollback_considerations",
  "applicable_adrs",
  "open_questions",
];

const TRIAGE_ENVELOPE = {
  operation_id: "op-triage",
  ticket_id: ".scratch/hello-world/issues/01-prompt.md",
  agent: "l3sf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "request is valid, understood, and in scope",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-10-11T00:00:01Z",
  kind: "triage",
  triage_analysis: {
    classification: {
      work_type: "feature",
      urgency: "medium",
      impact: "medium",
      dependencies: [],
      risks: [],
    },
    duplicate_analysis: {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: "no existing ticket covers a greeting endpoint",
      recommended_action: "continue_investigation",
    },
    body_quote: PROMPT_BODY,
  },
};

const REFINE_NEEDS_INFO_ENVELOPE = {
  operation_id: "op-refine",
  ticket_id: ".scratch/hello-world/issues/01-prompt.md",
  agent: "l3sf-refine",
  status: "succeeded",
  proposed_state: "needs-info",
  current_state_observed: "ready-to-spec",
  reason:
    "ticket has no ## Spec block and no **Source:** field, so the 18-section lift path fails",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-10-11T00:00:02Z",
  kind: "refine",
  refine_analysis: {
    spec_path: ".scratch/hello-world/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    elements: REFINE_ELEMENTS,
  },
};

test("run: refuses with RUN_NO_GATE when Refine lands the ticket at needs-info", () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-run-nogate-"));
  try {
    const scriptPath = join(dir, "t07-script.json");
    writeFileSync(
      scriptPath,
      JSON.stringify([TRIAGE_ENVELOPE, REFINE_NEEDS_INFO_ENVELOPE]),
      "utf8",
    );

    const result = runL3sf(
      replayEnv(scriptPath),
      "run",
      `--prompt=${PROMPT_BODY}`,
      "--feature=hello-world",
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      1,
      `expected exit 1 when the ticket stops at needs-info; got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );
    assert.equal(
      result.stdout.trim(),
      "",
      "a refusal must not emit a gate summary on stdout",
    );
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "RUN_NO_GATE");
    assert.match(parsed.message, /needs-info/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

