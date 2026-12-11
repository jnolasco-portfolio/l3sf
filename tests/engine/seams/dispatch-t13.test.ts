// Ticket 07 seam tests (l3sf-github-tracker) — the GitHub-path T13 dispatch.
//
//   - dispatchT13FromInlineCi(options): the typed CI-result-driven
//     dispatch entry. Runs the same inline CI recipe (`ci-runner.ts`)
//     the CI Sub-agent runs against the implementation branch tip,
//     classifies the result via `lib/ci-classification.ts`'s
//     `recommendCiAnalysis`, and routes the transition per the
//     classification:
//       - passed                                       -> T13 (ready-for-ci -> ready-for-review)
//       - failed, retry classification                 -> T14 (ready-for-ci -> ready-to-implement)
//       - failed, blocked classification               -> awaiting-human-decision (T15 substitute, ADR-0005)
//       - failed, security/compliance classification  -> awaiting-human-decision (T16)
//
// On each route the seam builds the typed `ci` envelope the dispatch
// entry feeds into `decide`, posts the audit Issue comment via
// `gh issue comment <n> --body <comment>`, and (for T13) records the
// commit SHA on the audit comment.
//
// Current scope routes CI inline (per `lib/ci-runner.ts`); there is no
// remote CI service to read on PR-B. The "GitHub tracker" view of
// the CI result is therefore the same source the CI Sub-agent uses:
// `runCi` against the implementation branch tip.
//
// Tests inject a `shellOut` cassette (mirroring the dispatch-t08 /
// refine-github-path / implement-github-path patterns) so the `gh`
// CLI is never spawned. The CI step results flow through `ci-runner.ts`
// unchanged — tests inject literal `CiStepResult[]` so the
// classification surface is exercised deterministically.
import { test } from "node:test";
import assert from "node:assert/strict";

import { dispatchT13FromInlineCi } from "../../../lib/engine/seams/dispatch-t13.ts";
import type { CiStepResult } from "../../../lib/ci-classification.ts";

const ISSUE_NUMBER = 42;
const REPO = "acme/widgets";
const TICKET_PATH =
  ".scratch/l3sf-github-tracker/issues/06-gh-tracker-t11-implement-pr.md";
const COMMIT_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const SPEC_VERSION = "1.0.0";
const AC_VERSION = "1.1.0";
const OPERATION_ID = "op-t13-001";

function makeShellOut(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

function passedSteps(): CiStepResult[] {
  return [
    {
      name: "typecheck",
      command: "npm run typecheck",
      kind: "static-analysis",
      ok: true,
      exit_code: 0,
      stdout: "",
      stderr: "",
      duration_ms: 1200,
    },
    {
      name: "test",
      command: "npm run test",
      kind: "test",
      ok: true,
      exit_code: 0,
      stdout: "all tests passed",
      stderr: "",
      duration_ms: 4500,
    },
  ];
}

function failedSteps(kind: CiStepResult["kind"]): CiStepResult[] {
  return [
    {
      name: kind,
      command: `npm run ${kind}`,
      kind,
      ok: false,
      exit_code: 1,
      stdout: "",
      stderr: `failure in ${kind}`,
      duration_ms: 800,
    },
  ];
}

function baseOptions(opts?: {
  steps?: CiStepResult[];
  shellOut?: (cmd: string) => Promise<{ stdout: string }>;
  operationId?: string;
}) {
  return {
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    ticketPath: TICKET_PATH,
    commitSha: COMMIT_SHA,
    specVersion: SPEC_VERSION,
    acceptanceCriteriaVersion: AC_VERSION,
    operationId: opts?.operationId ?? OPERATION_ID,
    steps: opts?.steps ?? passedSteps(),
    shellOut:
      opts?.shellOut ??
      (async () => ({ stdout: "" })),
  };
}

test("dispatch-t13: passed CI fires T13 with proposed_state ready-for-review", async () => {
  const result = await dispatchT13FromInlineCi(baseOptions());
  assert.equal(result.kind, "t13_proposed");
  if (result.kind !== "t13_proposed") return;
  assert.equal(result.envelope.proposed_state, "ready-for-review");
  assert.equal(result.envelope.current_state_observed, "ready-for-ci");
});

test("dispatch-t13: T13 envelope carries ci_analysis with result=passed and failure_classification=null", async () => {
  const result = await dispatchT13FromInlineCi(baseOptions());
  assert.equal(result.kind, "t13_proposed");
  if (result.kind !== "t13_proposed") return;
  assert.equal(result.envelope.kind, "ci");
  assert.equal(result.envelope.ci_analysis.result, "passed");
  assert.equal(result.envelope.ci_analysis.failure_classification, null);
  assert.equal(result.envelope.ci_analysis.steps.length, 2);
});

test("dispatch-t13: T13 Issue comment records T-number, decision ci_passed, commit_sha, versions, operation_id", async () => {
  const { fn, recorded } = makeShellOut(() => "");
  const result = await dispatchT13FromInlineCi(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "t13_proposed");
  if (result.kind !== "t13_proposed") return;

  // Audit comment was posted exactly once.
  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  const body = commentCmds[0] ?? "";

  assert.match(body, /\bT13\b/, `must contain T13: ${body}`);
  assert.match(body, /\bci_passed\b/, `must contain ci_passed decision: ${body}`);
  assert.match(body, new RegExp(`\\b${COMMIT_SHA}\\b`), `must contain commit_sha: ${body}`);
  assert.match(body, new RegExp(`\\b${SPEC_VERSION}\\b`), `must contain spec_version: ${body}`);
  assert.match(body, new RegExp(`\\b${AC_VERSION}\\b`), `must contain acceptance_criteria_version: ${body}`);
  assert.match(body, new RegExp(`\\b${OPERATION_ID}\\b`), `must contain operation_id: ${body}`);
});

test("dispatch-t13: failed CI with retry classification (test) routes T14 to ready-to-implement", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("test") }),
  );
  assert.equal(result.kind, "t14_proposed");
  if (result.kind !== "t14_proposed") return;
  assert.equal(result.envelope.proposed_state, "ready-to-implement");
  assert.equal(result.envelope.current_state_observed, "ready-for-ci");
  assert.equal(result.envelope.ci_analysis.failure_classification, "test");
});

test("dispatch-t13: failed CI with retry classification (static-analysis) routes T14", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("static-analysis") }),
  );
  assert.equal(result.kind, "t14_proposed");
});

test("dispatch-t13: failed CI with retry classification (implementation) routes T14", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("implementation") }),
  );
  assert.equal(result.kind, "t14_proposed");
});

test("dispatch-t13: failed CI with blocked classification (infrastructure) routes awaiting-human-decision (T15 substitute)", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("infrastructure") }),
  );
  assert.equal(result.kind, "awaiting_human_decision_proposed");
  if (result.kind !== "awaiting_human_decision_proposed") return;
  assert.equal(result.envelope.proposed_state, "awaiting-human-decision");
  assert.equal(result.envelope.current_state_observed, "ready-for-ci");
  // T15 substitute records the free_form_decision rationale.
  assert.equal(result.envelope.refine_approval.decision, "free_form_decision");
  // T15-substitute surfaces the failure classification in the rationale.
  assert.match(
    result.envelope.refine_approval.rationale,
    /infrastructure/,
  );
});

test("dispatch-t13: failed CI with blocked classification (dependency) routes awaiting-human-decision", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("dependency") }),
  );
  assert.equal(result.kind, "awaiting_human_decision_proposed");
});

test("dispatch-t13: failed CI with blocked classification (flaky/indeterminate) routes awaiting-human-decision", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("flaky/indeterminate") }),
  );
  assert.equal(result.kind, "awaiting_human_decision_proposed");
});

test("dispatch-t13: failed CI with security/compliance classification routes awaiting-human-decision (T16)", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("security/compliance") }),
  );
  assert.equal(result.kind, "awaiting_human_decision_proposed");
  if (result.kind !== "awaiting_human_decision_proposed") return;
  // T16 keeps security/compliance on the main flow but pauses for human review.
  assert.equal(result.envelope.refine_approval.decision, "human_decision_required");
  assert.match(
    result.envelope.refine_approval.rationale,
    /security\/compliance/,
  );
});

test("dispatch-t13: T14 Issue comment records T-number, decision iterate, failing step name, commit_sha, operation_id", async () => {
  const { fn, recorded } = makeShellOut(() => "");
  const result = await dispatchT13FromInlineCi(
    baseOptions({
      steps: failedSteps("test"),
      shellOut: fn,
    }),
  );

  assert.equal(result.kind, "t14_proposed");
  if (result.kind !== "t14_proposed") return;

  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  const body = commentCmds[0] ?? "";

  assert.match(body, /\bT14\b/, `must contain T14: ${body}`);
  assert.match(body, /\biterate\b/, `must contain iterate decision: ${body}`);
  // The failing step name surfaces in the audit comment.
  assert.match(body, /\btest\b/, `must contain failing step name 'test': ${body}`);
  assert.match(body, new RegExp(`\\b${COMMIT_SHA}\\b`));
  assert.match(body, new RegExp(`\\b${OPERATION_ID}\\b`));
});

test("dispatch-t13: gh issue comment post failure is SOFT — applied result still returned, warning recorded", async () => {
  // T13 happy path with a gh issue comment that throws. The envelope is
  // still fully populated and the dispatch entry still applies the
  // transition.
  const { fn } = makeShellOut((cmd) => {
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    return "";
  });

  const result = await dispatchT13FromInlineCi(baseOptions({ shellOut: fn }));
  assert.equal(result.kind, "t13_proposed");
  if (result.kind !== "t13_proposed") return;
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0] ?? "", /issue comment post failed/i);
});

test("dispatch-t13: T13 envelope validates against CiAnalysisSchema cross-field consistency", async () => {
  // The schema rejects `result=passed` with a non-null `failure_classification`.
  // The seam must produce a self-consistent envelope.
  const result = await dispatchT13FromInlineCi(baseOptions());
  assert.equal(result.kind, "t13_proposed");
  if (result.kind !== "t13_proposed") return;

  // Re-parse through the canonical schema so a regression in the seam's
  // self-consistency surfaces immediately.
  const { CiAnalysisSchema } = await import(
    "../../../lib/engine/envelope_impl/schemas.ts"
  );
  const validation = CiAnalysisSchema.safeParse(result.envelope.ci_analysis);
  assert.equal(
    validation.success,
    true,
    `CiAnalysis must validate against the schema; got: ${JSON.stringify(result.envelope.ci_analysis)}`,
  );
});

test("dispatch-t13: passed envelope carries test-report + build-log output artifacts", async () => {
  // T13 records the CI artifacts the audit log joins against (mirrors
  // the CI subgraph's emit node).
  const result = await dispatchT13FromInlineCi(baseOptions());
  assert.equal(result.kind, "t13_proposed");
  if (result.kind !== "t13_proposed") return;
  const ids = result.envelope.output_artifacts.map((a) => a.artifact_id);
  assert.ok(ids.includes("ci-test-report"), `must include ci-test-report; got ${ids.join(", ")}`);
  assert.ok(ids.includes("ci-build-log"), `must include ci-build-log; got ${ids.join(", ")}`);
});

test("dispatch-t13: failed-envelope (T14) also carries ci artifacts (audit trail binds the failure to the run)", async () => {
  const result = await dispatchT13FromInlineCi(
    baseOptions({ steps: failedSteps("test") }),
  );
  assert.equal(result.kind, "t14_proposed");
  if (result.kind !== "t14_proposed") return;
  const ids = result.envelope.output_artifacts.map((a) => a.artifact_id);
  assert.ok(ids.includes("ci-test-report"), `must include ci-test-report; got ${ids.join(", ")}`);
  assert.ok(ids.includes("ci-build-log"), `must include ci-build-log; got ${ids.join(", ")}`);
});