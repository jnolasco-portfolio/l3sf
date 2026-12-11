// Full current-scope transition matrix regression test (qa-e2e-l3sf skill).
//
// Drives every current-scope transition (T01–T29 except T04/T15/T22/T30/T31/T32)
// through the real CLI seam (`tsx bin/l3sf.ts`) using the replay-envelope
// shortcut. Each transition seeds a ticket at its `from_state`, runs
// `l3sf dispatch <NN>` (or `l3sf answer-gate <NN>` for human gates) with
// `L3SF_REPLAY_ENVELOPE=<inline-json>`, and asserts the on-disk ticket
// state matches the transition's `to_state`.
//
// The envelope-shape fixes catalogued in `.scratch/qa-e2e-2026-10-02/REPORT.md`
// are baked in here so this test will fail loudly if a gate contract drifts.
//
// No LLM, no network, no real opencode binary. The replay cassette path
// (lib/engine/replay-cassette.ts) returns the canned envelope directly
// from the subgraph's model slot.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");

const FEATURE = "qa-e2e";
const ISSUES_REL = `.scratch/${FEATURE}/issues`;
const SPEC_PATH_REL = `.scratch/${FEATURE}/spec.md`;

const SPEC_VERSION = "1.0.0";
const AC_VERSION = "1.0.0";
// Ticket 12 (rerun): the review staleness guard is live in replay mode, so
// the T11 `[commit: …]` bindings and the envelope pins must name a commit
// that is the target repo's real HEAD (the matrix commits nothing after
// init, so the init SHA is stable for the whole walk). Set inside the test
// body right after `git init`.
let IMPLEMENT_COMMIT = "abc1234";
const MERGE_COMMIT = "deadbeef";

const ARTIFACT_REF = "qa-e2e-regression";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runL3sf(env: Record<string, string>, ...args: string[]): CliResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd: tmpdir(), // overridden per-command via --cwd
    env: { ...process.env, ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function dispatch(
  target: string,
  nn: string,
  envelope: unknown,
): CliResult {
  const env = { L3SF_REPLAY_ENVELOPE: JSON.stringify(envelope) };
  return runL3sf(env, "dispatch", nn, `--feature=${FEATURE}`, `--cwd=${target}`);
}

function answerGate(
  target: string,
  nn: string,
  decision: string,
  opts: { specVersion?: string; acVersion?: string } = {},
): CliResult {
  const flags = [
    "answer-gate",
    nn,
    `--feature=${FEATURE}`,
    `--decision=${decision}`,
    `--cwd=${target}`,
  ];
  if (opts.specVersion) flags.push(`--spec-version=${opts.specVersion}`);
  if (opts.acVersion) flags.push(`--acceptance-criteria-version=${opts.acVersion}`);
  return runL3sf({}, ...flags);
}

interface SeededTicket {
  nn: string;
  slug: string;
  path: string;
}

function seedTicket(
  target: string,
  counter: { i: number },
  opts: {
    title: string;
    status: string;
    preAudit?: Record<string, unknown>[];
    checklist?: string[];
  },
): SeededTicket {
  counter.i += 1;
  const nn = String(counter.i).padStart(2, "0");
  const slug = opts.title.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 60);
  const path = join(target, ISSUES_REL, `${nn}-${slug}.md`);
  const audit = (opts.preAudit ?? [])
    .map((e) => JSON.stringify({ ...e, ticket_id: `.scratch/${FEATURE}/issues/${nn}-${slug}.md` }))
    .join("\n");
  const checklistLines = (opts.checklist ?? []).map((line) => `- [ ] ${line}`).join("\n");
  mkdirSync(join(target, ISSUES_REL), { recursive: true });
  writeFileSync(
    path,
    `Status: ${opts.status}\n\n# ${nn}: ${opts.title}\n${checklistLines ? `\n${checklistLines}` : ""}\n\n## Audit\n${audit ? `${audit}\n` : ""}`,
  );
  return { nn, slug, path };
}

function ticketStatus(target: string, t: SeededTicket): string | null {
  const content = readFileSync(t.path, "utf8");
  const m = content.match(/^Status:\s*(\S+)/m);
  return m?.[1] ?? null;
}

function ticketAuditEvents(target: string, t: SeededTicket): Record<string, unknown>[] {
  const content = readFileSync(t.path, "utf8");
  const section = content.split(/^##\s+Audit\s*$/m)[1] ?? "";
  return section
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l));
}

// Writes a durable spec.md for the matrix feature (QA bug 03 regression:
// spec-bearing feature → T06 fast-forward). Mirrors the fixture shape in
// tests/engine/seams/spec-probe.test.ts (parseRefineSpec must accept it and
// missingSpecElements must find none of the 18 template sections).
const DURABLE_SPEC_HEADINGS = [
  "Problem Statement", "Proposed Solution", "Out of Scope", "User Stories",
  "Functional Requirements", "Non-Functional Requirements", "Testing Strategy",
  "Testable Acceptance Criteria", "Edge Cases", "Error-Handling Requirements",
  "External Dependencies", "Codebase Anchors", "Data and Migration Considerations",
  "Security and Privacy Considerations", "Observability Requirements",
  "Rollback Considerations", "Applicable ADRs", "Open Questions",
] as const;

function writeDurableSpec(target: string, opts: { specVersion: string; acVersion: string; iter: string }): string {
  const body = DURABLE_SPEC_HEADINGS
    .map((h) => `## ${h}\n\nPlaceholder content for ${h}.\n`)
    .join("\n");
  const content = [
    "---",
    `spec_version: "${opts.specVersion}"`,
    `acceptance_criteria_version: "${opts.acVersion}"`,
    `iter: "${opts.iter}"`,
    "---",
    "",
    "# Matrix Spec",
    "",
    "Intro.",
    "",
    body,
    "",
  ].join("\n");
  const specPath = join(target, SPEC_PATH_REL);
  mkdirSync(dirname(specPath), { recursive: true });
  writeFileSync(specPath, content, "utf8");
  return specPath;
}

// ---------------------------------------------------------------------------
// Envelope builders — shape pinned by every transition gate in
// lib/orchestrator-decide.ts. Drift in any of these will fail the test.
// ---------------------------------------------------------------------------

const baseFrame = (
  nn: string,
  slug: string,
  opts: {
    kind: string;
    proposed_state: string;
    current_state_observed: string;
    agent: string;
    status?: string;
    output_artifacts?: unknown[];
    evidence_refs?: unknown[];
    reason?: string;
  },
): Record<string, unknown> => ({
  operation_id: `op-${opts.kind}-${nn}`,
  ticket_id: `.scratch/${FEATURE}/issues/${nn}-${slug}.md`,
  agent: opts.agent,
  status: opts.status ?? "succeeded",
  proposed_state: opts.proposed_state,
  current_state_observed: opts.current_state_observed,
  reason: opts.reason ?? "qa-e2e regression",
  output_artifacts: opts.output_artifacts ?? [],
  evidence_refs: opts.evidence_refs ?? [],
  warnings: [],
  errors: [],
  created_at: "2026-10-02T00:00:00Z",
});

const ALL_SPEC_ELEMENTS = [
  "problem_statement","proposed_solution","out_of_scope","user_stories",
  "functional_requirements","non_functional_requirements","testing_strategy",
  "testable_acceptance_criteria","edge_cases","error_handling_requirements",
  "external_dependencies","codebase_anchors","data_and_migration_considerations",
  "security_and_privacy_considerations","observability_requirements",
  "rollback_considerations","applicable_adrs","open_questions",
] as const;

function triageEnvelope(nn: string, slug: string, proposed: "needs-info" | "ready-to-spec" | "wontfix"): Record<string, unknown> {
  return {
    ...baseFrame(nn, slug, {
      kind: "triage",
      proposed_state: proposed,
      current_state_observed: "needs-triage",
      agent: "l3sf-triage",
      // T03 (wontfix) can be reached via duplicate / invalid / out-of-scope.
      // The gate only checks candidate_ticket_ids when is_duplicate=true, so
      // a non-duplicate close is fine.
      status: proposed === "needs-info" ? "needs_info" : "succeeded",
    }),
    kind: "triage",
    triage_analysis: {
      classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
      duplicate_analysis: {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "qa-e2e regression",
        recommended_action: "continue_investigation",
      },
      body_quote: `# ${nn}: ${slug}`,
    },
  };
}

function refineEnvelope(nn: string, slug: string, proposed: "spec-awaiting-human" | "needs-info"): Record<string, unknown> {
  const hasSpec = proposed === "spec-awaiting-human";
  return {
    ...baseFrame(nn, slug, {
      kind: "refine",
      proposed_state: proposed,
      current_state_observed: "ready-to-spec",
      agent: "l3sf-refine",
      status: proposed === "needs-info" ? "needs_info" : "succeeded",
      output_artifacts: hasSpec ? [{
        artifact_id: `artifact-spec-${ARTIFACT_REF}`,
        type: "specification",
        uri: `file:///artifact-spec-${ARTIFACT_REF}`,
        content_sha256: "a".repeat(64),
        created_at: "2026-10-02T00:00:00Z",
      }] : [],
      evidence_refs: hasSpec ? [{ artifact_id: `artifact-spec-${ARTIFACT_REF}` }] : [],
    }),
    kind: "refine",
    // refine_analysis must always be populated; Output.object Zod validates
    // non-empty spec_path/spec_version/ac_version/elements.
    refine_analysis: {
      spec_path: SPEC_PATH_REL,
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
      elements: [...ALL_SPEC_ELEMENTS],
    },
  };
}

function implementEnvelope(nn: string, slug: string, scopeChange: boolean): Record<string, unknown> {
  if (scopeChange) {
    return {
      ...baseFrame(nn, slug, {
        kind: "implement",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        agent: "l3sf-implement",
        status: "human_decision_required",
      }),
      kind: "implement",
      implement_analysis: {
        commit_sha: null,
        spec_version: SPEC_VERSION,
        acceptance_criteria_version: AC_VERSION,
        files_changed: [],
        tests_added: [],
        known_limitations: [],
        scope_change: true,
        scope_change_reason: "qa-e2e regression: simulating scope change to drive T12",
      },
    };
  }
  return {
    ...baseFrame(nn, slug, {
      kind: "implement",
      proposed_state: "ready-for-ci",
      current_state_observed: "ready-to-implement",
      agent: "l3sf-implement",
      output_artifacts: [{
        artifact_id: `commit-${IMPLEMENT_COMMIT}`,
        type: "commit",
        uri: `file:///commit-${IMPLEMENT_COMMIT}`,
        sha: IMPLEMENT_COMMIT,
        created_at: "2026-10-02T00:00:00Z",
      }],
      evidence_refs: [{ artifact_id: `commit-${IMPLEMENT_COMMIT}` }],
    }),
    kind: "implement",
    implement_analysis: {
      commit_sha: IMPLEMENT_COMMIT,
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
      files_changed: ["src/index.ts"],
      tests_added: ["tests/index.test.ts"],
      known_limitations: [],
      scope_change: false,
      scope_change_reason: null,
    },
  };
}

function ciEnvelope(nn: string, slug: string, opts: { kind: "T13" | "T14" | "T16" }): Record<string, unknown> {
  const passed = opts.kind === "T13";
  // CI failure classifications are the seven entries in
  // lib/ci-classification.ts:CI_FAILURE_CLASSIFICATIONS. T16 requires
  // `security/compliance` (slash form); T14 requires a retry classification.
  const failureClassification =
    opts.kind === "T14" ? "static-analysis" :
    opts.kind === "T16" ? "security/compliance" :
    null;
  return {
    ...baseFrame(nn, slug, {
      kind: "ci",
      proposed_state: passed ? "ready-for-review" : opts.kind === "T14" ? "ready-to-implement" : "awaiting-human-decision",
      current_state_observed: "ready-for-ci",
      agent: "l3sf-orchestrator",
      status: passed ? "succeeded" : opts.kind === "T14" ? "failed" : "human_decision_required",
      output_artifacts: [{
        artifact_id: `ci-${opts.kind}-${IMPLEMENT_COMMIT}`,
        type: passed ? "test-report" : "build-log",
        uri: `file:///ci-${opts.kind}-${IMPLEMENT_COMMIT}`,
        content_sha256: "a".repeat(64),
        created_at: "2026-10-02T00:00:00Z",
      }],
      evidence_refs: [{ artifact_id: `ci-${opts.kind}-${IMPLEMENT_COMMIT}` }],
    }),
    kind: "ci",
    ci_analysis: passed ? {
      result: "passed",
      failure_classification: null,
      reason: "qa-e2e regression: CI passed",
      steps: [{
        name: "typecheck and tests",
        command: "npm run typecheck && npm test",
        kind: "static-analysis",
        ok: true,
        exit_code: 0,
        stdout: "all checks passed",
        stderr: "",
        duration_ms: 1000,
      }],
    } : {
      result: "failed",
      failure_classification: failureClassification,
      reason: `qa-e2e regression: CI failed (${failureClassification})`,
      steps: [{
        name: "typecheck and tests",
        command: "npm run typecheck && npm test",
        kind: failureClassification,
        ok: false,
        exit_code: 1,
        stdout: "",
        stderr: "qa-e2e regression: simulated failure",
        duration_ms: 1000,
      }],
    },
  };
}

function reviewEnvelope(nn: string, slug: string, kind: "T17" | "T18" | "T19"): Record<string, unknown> {
  const proposed = { T17: "ready-to-implement", T18: "ready-for-verify", T19: "awaiting-human-decision" }[kind];
  const result = { T17: "changes_requested", T18: "approved", T19: "human_decision_required" }[kind];
  const status = { T17: "failed", T18: "succeeded", T19: "human_decision_required" }[kind];
  const artifactId = `review-${kind}-${IMPLEMENT_COMMIT}`;
  const findings = kind === "T17" ? [{
    finding_id: "qa-blocking-1",
    dimension: "correctness",
    severity: "blocking",
    file: "src/index.ts",
    location: "1:1",
    description: "qa-e2e regression: simulated blocking review finding",
    impact: "qa-e2e regression",
    recommendation: "fix it",
  }] : kind === "T19" ? [{
    finding_id: "qa-human-1",
    dimension: "design quality",
    severity: "non_blocking",
    file: "src/index.ts",
    location: "1:1",
    description: "qa-e2e regression: needs human judgment",
    impact: "qa-e2e regression",
    recommendation: "review",
  }] : [];
  return {
    ...baseFrame(nn, slug, {
      kind: "review",
      proposed_state: proposed,
      current_state_observed: "ready-for-review",
      agent: "l3sf-review",
      status,
      output_artifacts: [{
        artifact_id: artifactId,
        type: "review",
        uri: `file:///${artifactId}`,
        content_sha256: "a".repeat(64),
        created_at: "2026-10-02T00:00:00Z",
      }],
      evidence_refs: [{ artifact_id: artifactId }],
    }),
    kind: "review",
    review_analysis: {
      result,
      reviewed_commit_sha: IMPLEMENT_COMMIT,
      findings,
      reason: `qa-e2e regression: review (${kind})`,
    },
  };
}

function verifyEnvelope(nn: string, slug: string, kind: "T20" | "T21" | "T23"): Record<string, unknown> {
  const proposed = { T20: "awaiting-human-decision", T21: "ready-to-implement", T23: "awaiting-human-decision" }[kind];
  const result = { T20: "passed", T21: "failed", T23: "blocked" }[kind];
  const status = { T20: "succeeded", T21: "failed", T23: "human_decision_required" }[kind];
  const artifactId = `verify-${kind}-${IMPLEMENT_COMMIT}`;
  const criteria = kind === "T20" ? [{
    criterion_id: "AC-001",
    status: "passed",
    evidence_refs: [],
    notes: "qa-e2e regression: passed",
  }] : kind === "T21" ? [{
    criterion_id: "AC-001",
    status: "failed",
    evidence_refs: [],
    notes: "qa-e2e regression: failed",
  }, {
    criterion_id: "AC-002",
    status: "passed",
    evidence_refs: [],
    notes: "qa-e2e regression: passed",
  }] : [{
    criterion_id: "AC-001",
    status: "blocked",
    evidence_refs: [],
    notes: "qa-e2e regression: blocked",
  }];
  return {
    ...baseFrame(nn, slug, {
      kind: "verify",
      proposed_state: proposed,
      current_state_observed: "ready-for-verify",
      agent: "l3sf-verify",
      status,
      output_artifacts: [{
        artifact_id: artifactId,
        type: "verification",
        uri: `file:///${artifactId}`,
        content_sha256: "a".repeat(64),
        created_at: "2026-10-02T00:00:00Z",
      }],
      evidence_refs: [{ artifact_id: artifactId }],
    }),
    kind: "verify",
    verification_analysis: {
      commit_sha: IMPLEMENT_COMMIT,
      acceptance_criteria_results: criteria,
      commands_run: ["npm test"],
      environment: {
        operating_system: "linux",
        runtime_versions: { node: "22.x" },
        dependency_lock_hash: "b".repeat(64),
      },
      result,
    },
  };
}

function mergeEnvelope(nn: string, slug: string, kind: "T28" | "T29", ctx: {
  reviewArtifact?: string;
  verifyArtifact?: string;
  approvalArtifact?: string;
}): Record<string, unknown> {
  const reviewArtifact = ctx.reviewArtifact ?? `review-T18-${IMPLEMENT_COMMIT}`;
  const verifyArtifact = ctx.verifyArtifact ?? `verify-T20-${IMPLEMENT_COMMIT}`;
  const approvalArtifact = ctx.approvalArtifact ?? `approval-T26-${IMPLEMENT_COMMIT}`;
  if (kind === "T28") {
    return {
      ...baseFrame(nn, slug, {
        kind: "merge",
        proposed_state: "done",
        current_state_observed: "ready-to-merge",
        agent: "l3sf-merge",
        output_artifacts: [{
          artifact_id: `merge-${MERGE_COMMIT}`,
          type: "merge-record",
          uri: `file:///merge-${MERGE_COMMIT}`,
          sha: MERGE_COMMIT,
          created_at: "2026-10-02T00:00:00Z",
        }],
        evidence_refs: [{ artifact_id: `merge-${MERGE_COMMIT}` }],
      }),
      kind: "merge",
      merge_analysis: {
        result: "merged",
        source_branch: `feat/${FEATURE}/${nn}`,
        target_branch: "master",
        approved_commit_sha: IMPLEMENT_COMMIT,
        merge_strategy: "merge",
        guard_checks: [
          { guard: "target_branch_correct", status: "passed", notes: "qa" },
          { guard: "approved_commit_current", status: "passed", notes: "qa" },
          { guard: "human_merge_approval_valid", status: "passed", notes: "qa" },
          { guard: "review_approval_valid", status: "passed", notes: "qa" },
          { guard: "verification_evidence_valid", status: "passed", notes: "qa" },
          { guard: "no_unresolved_blocking_findings", status: "passed", notes: "qa" },
          { guard: "merge_strategy_authorized", status: "passed", notes: "qa" },
          { guard: "branch_protection_satisfied", status: "passed", notes: "qa" },
        ],
        conflict_detected: false,
        merge_record: {
          ticket_id: `.scratch/${FEATURE}/issues/${nn}-${slug}.md`,
          source_branch: `feat/${FEATURE}/${nn}`,
          target_branch: "master",
          approved_commit_sha: IMPLEMENT_COMMIT,
          merge_commit_sha: MERGE_COMMIT,
          merge_strategy: "merge",
          merged_at: "2026-10-02T00:00:00Z",
          verification_artifact_id: verifyArtifact,
          review_artifact_id: reviewArtifact,
          human_approval_id: approvalArtifact,
        },
        reason: "qa-e2e regression: all guards passed",
      },
    };
  }
  // T29: requires a merge-record output artifact (TRANSITION_POLICY.T29
  // evidenceArtifactTypes) even though merge_analysis.merge_record is null.
  return {
    ...baseFrame(nn, slug, {
      kind: "merge",
      proposed_state: "awaiting-human-decision",
      current_state_observed: "ready-to-merge",
      agent: "l3sf-merge",
      status: "human_decision_required",
      output_artifacts: [{
        artifact_id: `merge-record-attempt-${MERGE_COMMIT}`,
        type: "merge-record",
        uri: `file:///merge-record-attempt-${MERGE_COMMIT}`,
        sha: MERGE_COMMIT,
        created_at: "2026-10-02T00:00:00Z",
      }],
      evidence_refs: [{ artifact_id: `merge-record-attempt-${MERGE_COMMIT}` }],
    }),
    kind: "merge",
    merge_analysis: {
      result: "human_decision_required",
      source_branch: `feat/${FEATURE}/${nn}`,
      target_branch: "master",
      approved_commit_sha: IMPLEMENT_COMMIT,
      merge_strategy: "merge",
      guard_checks: [
        { guard: "target_branch_correct", status: "failed", notes: "qa: simulated guard failure" },
        { guard: "approved_commit_current", status: "passed", notes: "qa" },
        { guard: "human_merge_approval_valid", status: "passed", notes: "qa" },
        { guard: "review_approval_valid", status: "passed", notes: "qa" },
        { guard: "verification_evidence_valid", status: "passed", notes: "qa" },
        { guard: "no_unresolved_blocking_findings", status: "passed", notes: "qa" },
        { guard: "merge_strategy_authorized", status: "passed", notes: "qa" },
        { guard: "branch_protection_satisfied", status: "passed", notes: "qa" },
      ],
      conflict_detected: true,
      merge_record: null,
      reason: "qa-e2e regression: simulated merge conflict",
    },
  };
}

// ---------------------------------------------------------------------------
// Per-transition driver
// ---------------------------------------------------------------------------

interface TransitionResult {
  transition: string;
  phase: string;
  expectedTo: string;
  actualStatus: string | null;
  passed: boolean;
  exitCode: number | null;
  stderr: string;
  ticket: { nn: string; slug: string };
}

function runTransition(args: {
  transition: string;
  phase: string;
  ticket: SeededTicket;
  expectedTo: string;
  fn: () => CliResult;
}): TransitionResult {
  const result = args.fn();
  const actualStatus = ticketStatus(process.env["QA_TARGET"] ?? "", args.ticket);
  return {
    transition: args.transition,
    phase: args.phase,
    ticket: { nn: args.ticket.nn, slug: args.ticket.slug },
    expectedTo: args.expectedTo,
    actualStatus,
    passed: result.status === 0 && actualStatus === args.expectedTo,
    exitCode: result.status,
    stderr: result.stderr.trim(),
  };
}

// ===========================================================================
// The regression test
// ===========================================================================

test("qa-e2e: every current-scope transition driven through the CLI seam (T01..T29)", () => {
  const target = mkdtempSync(join(tmpdir(), "l3sf-qa-e2e-"));
  process.env["QA_TARGET"] = target;

  // Bootstrap the target repo (Phase A from the qa-e2e-l3sf skill).
  spawnSync("git", ["init", "-q"], { cwd: target });
  spawnSync("git", ["config", "user.email", "qa@l3sf.local"], { cwd: target });
  spawnSync("git", ["config", "user.name", "QA Regression"], { cwd: target });
  spawnSync("git", ["commit", "--allow-empty", "-q", "-m", "init"], { cwd: target });
  // Ticket 12 (rerun): every audit binding and envelope pin below carries
  // this real SHA, so the binding == HEAD invariant holds with the
  // staleness guard enforced in replay mode.
  IMPLEMENT_COMMIT = spawnSync("git", ["rev-parse", "HEAD"], { cwd: target, encoding: "utf8" })
    .stdout.trim();

  const setupResult = runL3sf({}, "setup",
    "--non-interactive",
    "--tracker=local",
    "--labels=keep",
    "--layout=single",
    "--force",
    `--cwd=${target}`,
  );
  assert.equal(setupResult.status, 0,
    `l3sf setup failed: ${setupResult.stderr}`);

  const counter = { i: 0 };
  const results: TransitionResult[] = [];

  // ---- T01 ----
  const t01 = seedTicket(target, counter, { title: "greeting-endpoint", status: "needs-triage" });
  results.push(runTransition({
    transition: "T01", phase: "C1",
    ticket: t01, expectedTo: "needs-info",
    fn: () => dispatch(target, t01.nn, triageEnvelope(t01.nn, t01.slug, "needs-info")),
  }));

  // ---- T02 ----
  const t02 = seedTicket(target, counter, { title: "basic-feature", status: "needs-triage" });
  results.push(runTransition({
    transition: "T02", phase: "C1",
    ticket: t02, expectedTo: "ready-to-spec",
    fn: () => dispatch(target, t02.nn, triageEnvelope(t02.nn, t02.slug, "ready-to-spec")),
  }));

  // ---- T03 ----
  const t03 = seedTicket(target, counter, { title: "out-of-scope", status: "needs-triage" });
  results.push(runTransition({
    transition: "T03", phase: "C1",
    ticket: t03, expectedTo: "wontfix",
    fn: () => dispatch(target, t03.nn, triageEnvelope(t03.nn, t03.slug, "wontfix")),
  }));

  // ---- T05 (needs-info -> needs-triage) ----
  // Seed at needs-info, manually flip Status + add ## Comments, then dispatch
  // triage again. Manual Status edit is the qa-e2e-l3sf skill's documented
  // recovery-path maneuver.
  const t05 = seedTicket(target, counter, { title: "vague-request", status: "needs-info" });
  {
    const path = join(target, ISSUES_REL, `${t05.nn}-${t05.slug}.md`);
    const content = readFileSync(path, "utf8")
      .replace(/^Status: needs-info/m, "Status: needs-triage")
      .replace("## Audit", "## Comments\n\nProvided the missing context.\n\n## Audit");
    writeFileSync(path, content);
  }
  results.push(runTransition({
    transition: "T05", phase: "D",
    ticket: t05, expectedTo: "ready-to-spec",
    fn: () => dispatch(target, t05.nn, triageEnvelope(t05.nn, t05.slug, "ready-to-spec")),
  }));

  // ---- T06 ----
  const t06 = seedTicket(target, counter, { title: "needs-spec", status: "ready-to-spec", checklist: ["AC-001: Feature works"] });
  results.push(runTransition({
    transition: "T06", phase: "C2",
    ticket: t06, expectedTo: "spec-awaiting-human",
    fn: () => dispatch(target, t06.nn, refineEnvelope(t06.nn, t06.slug, "spec-awaiting-human")),
  }));

  // ---- T07 ----
  const t07 = seedTicket(target, counter, { title: "insufficient-context", status: "ready-to-spec" });
  results.push(runTransition({
    transition: "T07", phase: "D",
    ticket: t07, expectedTo: "needs-info",
    fn: () => dispatch(target, t07.nn, refineEnvelope(t07.nn, t07.slug, "needs-info")),
  }));

  // ---- T06 fast-forward on a spec-bearing feature (QA bug 03) ----
  // Regression pin for .scratch/qa-e2e-2026-10-13-bugs/issues/03
  // (spec-probe-preempts-t07). The T07 row above exercised the spec-less
  // path: the probe returns "absent", the Refine Sub-agent runs, and
  // refine proposes needs-info. This row pins the spec-bearing path: when
  // `.scratch/<feature>/spec.md` is durable at the dispatch's current iter,
  // the ADR-0020 fast-forward applies T06 with a `l3sf-spec-probe` envelope
  // and the Sub-agent (and therefore T07) never runs — the ticket lands at
  // `spec-awaiting-human` and the audit records the probe marker. T07 is
  // only reachable for spec-less features (documented in docs/spec.md).
  const t06ff = seedTicket(target, counter, { title: "spec-bearing-feature", status: "ready-to-spec" });
  const durableSpecPath = writeDurableSpec(target, {
    specVersion: SPEC_VERSION,
    acVersion: AC_VERSION,
    iter: "1", // fresh ticket → currentIter = (0 T06 events) + 1
  });
  results.push(runTransition({
    transition: "T06(ff)", phase: "C2",
    ticket: t06ff, expectedTo: "spec-awaiting-human",
    fn: () => dispatch(target, t06ff.nn, refineEnvelope(t06ff.nn, t06ff.slug, "spec-awaiting-human")),
  }));
  {
    const content = readFileSync(t06ff.path, "utf8");
    assert.match(
      content,
      /T06 fast-forward via spec-probe/,
      "spec-bearing T06 dispatch must record the spec-probe fast-forward marker in the audit reason",
    );
    assert.match(
      content,
      new RegExp(`evidence_refs.*artifact-spec-fast-forward-${FEATURE}-${t06ff.nn}-iter-1`),
      "audit must carry the canonical fast-forward spec artifact as evidence_refs",
    );
    // The feature must not gain a second Status: line or lose its H1 —
    // the exact shape of the clobber bug family this regression guards.
    assert.ok(!content.includes("**Status:**"), "no bolded Status: form in the normalized ticket");
    const statusCount = (content.match(/^Status:\s/gm) ?? []).length;
    assert.equal(statusCount, 1, "exactly one Status: line");
  }
  // Restore the spec-less invariant for the remaining rows (T08+) so the
  // rest of the matrix runs exactly as before this regression row.
  rmSync(durableSpecPath, { force: true });

  // ---- T06 fast-forward must ignore T06 `note` events (QA 2026-10-16-full, bug 02) ----
  // The T06 body-checklist and research-provenance renders append `note`
  // events tagged `transition_id: "T06"`. Counting those as refine rounds
  // inflates `currentIter`, the spec-probe misses, and the fast-forward is
  // silently skipped (the Sub-agent runs instead). Only `transition` events
  // may count. Pin it: a ticket with two T06 notes and a durable spec at
  // iter 1 must still fast-forward with `iter-1` evidence.
  const t06ffNotes = seedTicket(target, counter, {
    title: "spec-bearing-note-events",
    status: "ready-to-spec",
    preAudit: [
      {
        event_id: "evt-note-0001", event_type: "note", transition_id: "T06",
        from_state: "", to_state: "", actor_type: "orchestrator",
        actor_id: "l3sf-orchestrator", operation_id: "op-note-1",
        reason: "acceptance-criteria checklist replaced from spec.md (spec_version=x)",
        evidence_refs: [], timestamp: "2026-10-16T00:00:00.000Z",
      },
      {
        event_id: "evt-note-0002", event_type: "note", transition_id: "T06",
        from_state: "", to_state: "", actor_type: "orchestrator",
        actor_id: "l3sf-orchestrator", operation_id: "op-note-2",
        reason: "research provenance re-rendered from spec.md changelog",
        evidence_refs: [], timestamp: "2026-10-16T00:00:01.000Z",
      },
    ],
  });
  const durableSpecPath2 = writeDurableSpec(target, {
    specVersion: SPEC_VERSION, acVersion: AC_VERSION, iter: "1",
  });
  results.push(runTransition({
    transition: "T06(ff-notes)", phase: "C2",
    ticket: t06ffNotes, expectedTo: "spec-awaiting-human",
    fn: () => dispatch(target, t06ffNotes.nn, refineEnvelope(t06ffNotes.nn, t06ffNotes.slug, "spec-awaiting-human")),
  }));
  {
    const content = readFileSync(t06ffNotes.path, "utf8");
    assert.match(
      content,
      /T06 fast-forward via spec-probe/,
      "T06 note events must not inflate currentIter and suppress the fast-forward",
    );
    assert.match(
      content,
      new RegExp(`artifact-spec-fast-forward-${FEATURE}-${t06ffNotes.nn}-iter-1`),
      "the round number must stay 1 when only note events are present",
    );
  }
  rmSync(durableSpecPath2, { force: true });

  // ---- T08 ----
  results.push(runTransition({
    transition: "T08", phase: "C2",
    ticket: t06, expectedTo: "ready-to-implement",
    fn: () => answerGate(target, t06.nn, "approve_refinement",
      { specVersion: SPEC_VERSION, acVersion: AC_VERSION }),
  }));

  // ---- T09 ----
  const t09 = seedTicket(target, counter, { title: "needs-changes", status: "spec-awaiting-human" });
  results.push(runTransition({
    transition: "T09", phase: "C2",
    ticket: t09, expectedTo: "ready-to-spec",
    fn: () => answerGate(target, t09.nn, "request_changes",
      { specVersion: SPEC_VERSION, acVersion: AC_VERSION }),
  }));

  // ---- T10 ----
  const t10 = seedTicket(target, counter, { title: "rejected-spec", status: "spec-awaiting-human" });
  results.push(runTransition({
    transition: "T10", phase: "C2",
    ticket: t10, expectedTo: "wontfix",
    fn: () => answerGate(target, t10.nn, "reject",
      { specVersion: SPEC_VERSION, acVersion: AC_VERSION }),
  }));

  // ---- T11 ----
  results.push(runTransition({
    transition: "T11", phase: "C3",
    ticket: t06, expectedTo: "ready-for-ci",
    fn: () => dispatch(target, t06.nn, implementEnvelope(t06.nn, t06.slug, false)),
  }));

  // ---- T12 ----
  const t12 = seedTicket(target, counter, { title: "scope-change-needed", status: "ready-to-implement" });
  results.push(runTransition({
    transition: "T12", phase: "C3",
    ticket: t12, expectedTo: "awaiting-human-decision",
    fn: () => dispatch(target, t12.nn, implementEnvelope(t12.nn, t12.slug, true)),
  }));

  // ---- T24 ----
  results.push(runTransition({
    transition: "T24", phase: "C3",
    ticket: t12, expectedTo: "ready-to-implement",
    fn: () => answerGate(target, t12.nn, "iterate"),
  }));

  // ---- T27 ----
  const t27 = seedTicket(target, counter, { title: "killed-after-verify", status: "awaiting-human-decision" });
  results.push(runTransition({
    transition: "T27", phase: "C3",
    ticket: t27, expectedTo: "wontfix",
    fn: () => answerGate(target, t27.nn, "kill"),
  }));

  // ---- T25 (scope-change approval → re-spec) ----
  // Drives the full scope-change loop: T25 → T06 → T08 → T11 on a single
  // ticket. Proves a Human Approver can expand scope mid-workflow and the
  // ticket re-enters the spec stage, gets a fresh refinement, and re-implements.
  const t25 = seedTicket(target, counter, { title: "scope-change-approved", status: "awaiting-human-decision" });
  results.push(runTransition({
    transition: "T25", phase: "C3",
    ticket: t25, expectedTo: "ready-to-spec",
    fn: () => answerGate(target, t25.nn, "approve_scope_change"),
  }));

  // ---- T25→T06 (re-entry to refine) ----
  results.push(runTransition({
    transition: "T06", phase: "C2",
    ticket: t25, expectedTo: "spec-awaiting-human",
    fn: () => dispatch(target, t25.nn, refineEnvelope(t25.nn, t25.slug, "spec-awaiting-human")),
  }));

  // ---- T25→T08 (approve re-specification) ----
  results.push(runTransition({
    transition: "T08", phase: "C2",
    ticket: t25, expectedTo: "ready-to-implement",
    fn: () => answerGate(target, t25.nn, "approve_refinement",
      { specVersion: SPEC_VERSION, acVersion: AC_VERSION }),
  }));

  // ---- T25→T11 (re-implement after scope change) ----
  results.push(runTransition({
    transition: "T11", phase: "C3",
    ticket: t25, expectedTo: "ready-for-ci",
    fn: () => dispatch(target, t25.nn, implementEnvelope(t25.nn, t25.slug, false)),
  }));

  // ---- T13 ----
  results.push(runTransition({
    transition: "T13", phase: "C4",
    ticket: t06, expectedTo: "ready-for-review",
    fn: () => dispatch(target, t06.nn, ciEnvelope(t06.nn, t06.slug, { kind: "T13" })),
  }));

  // ---- T14 ----
  const t14 = seedTicket(target, counter, { title: "ci-failed-retry", status: "ready-for-ci" });
  results.push(runTransition({
    transition: "T14", phase: "C4",
    ticket: t14, expectedTo: "ready-to-implement",
    fn: () => dispatch(target, t14.nn, ciEnvelope(t14.nn, t14.slug, { kind: "T14" })),
  }));

  // ---- T16 ----
  const t16 = seedTicket(target, counter, { title: "ci-security-issue", status: "ready-for-ci" });
  results.push(runTransition({
    transition: "T16", phase: "C4",
    ticket: t16, expectedTo: "awaiting-human-decision",
    fn: () => dispatch(target, t16.nn, ciEnvelope(t16.nn, t16.slug, { kind: "T16" })),
  }));

  // ---- T18 ----
  results.push(runTransition({
    transition: "T18", phase: "C5",
    ticket: t06, expectedTo: "ready-for-verify",
    fn: () => dispatch(target, t06.nn, reviewEnvelope(t06.nn, t06.slug, "T18")),
  }));

  // ---- T17 ----
  const t17 = seedTicket(target, counter, { title: "review-changes", status: "ready-for-review" });
  results.push(runTransition({
    transition: "T17", phase: "C5",
    ticket: t17, expectedTo: "ready-to-implement",
    fn: () => dispatch(target, t17.nn, reviewEnvelope(t17.nn, t17.slug, "T17")),
  }));

  // ---- T19 ----
  const t19 = seedTicket(target, counter, { title: "review-human-decision", status: "ready-for-review" });
  results.push(runTransition({
    transition: "T19", phase: "C5",
    ticket: t19, expectedTo: "awaiting-human-decision",
    fn: () => dispatch(target, t19.nn, reviewEnvelope(t19.nn, t19.slug, "T19")),
  }));

  // ---- T20 ----
  results.push(runTransition({
    transition: "T20", phase: "C6",
    ticket: t06, expectedTo: "awaiting-human-decision",
    fn: () => dispatch(target, t06.nn, verifyEnvelope(t06.nn, t06.slug, "T20")),
  }));

  // ---- T21 / T23 ----
  // The verify gate extracts the implementation commit from the last T11
  // audit event's reason via the regex
  // `/\[commit: ([0-9a-f]{7,40}); spec [^\]]*\]\s*$/i`. Seed a T11 event whose
  // reason ends with that binding bracket. This is the qa-e2e-l3sf skill's
  // fixture setup pattern: the transition itself is what's exercised.
  const t11BindingReason =
    `qa-e2e regression: pre-seeded T11 for verify-gate reference [commit: ${IMPLEMENT_COMMIT}; spec ${SPEC_VERSION}; acceptance criteria ${AC_VERSION}]`;
  const t21 = seedTicket(target, counter, {
    title: "verify-failed",
    status: "ready-for-verify",
    preAudit: [{
      event_id: "evt-pre-t11",
      event_type: "transition",
      transition_id: "T11",
      from_state: "ready-to-implement",
      to_state: "ready-for-ci",
      actor_type: "agent",
      actor_id: "l3sf-implement",
      operation_id: "op-pre-t11",
      reason: t11BindingReason,
      evidence_refs: [{ artifact_id: `commit-${IMPLEMENT_COMMIT}` }],
      timestamp: "2026-10-02T00:00:00Z",
    }],
    checklist: ["AC-001: First criterion", "AC-002: Second criterion"],
  });
  results.push(runTransition({
    transition: "T21", phase: "C6",
    ticket: t21, expectedTo: "ready-to-implement",
    fn: () => dispatch(target, t21.nn, verifyEnvelope(t21.nn, t21.slug, "T21")),
  }));

  const t23 = seedTicket(target, counter, {
    title: "verify-blocked",
    status: "ready-for-verify",
    preAudit: [{
      event_id: "evt-pre-t11",
      event_type: "transition",
      transition_id: "T11",
      from_state: "ready-to-implement",
      to_state: "ready-for-ci",
      actor_type: "agent",
      actor_id: "l3sf-implement",
      operation_id: "op-pre-t11",
      reason: t11BindingReason,
      evidence_refs: [{ artifact_id: `commit-${IMPLEMENT_COMMIT}` }],
      timestamp: "2026-10-02T00:00:00Z",
    }],
    checklist: ["AC-001: Criterion to block"],
  });
  results.push(runTransition({
    transition: "T23", phase: "C6",
    ticket: t23, expectedTo: "awaiting-human-decision",
    fn: () => dispatch(target, t23.nn, verifyEnvelope(t23.nn, t23.slug, "T23")),
  }));

  // ---- T28 (full chain to ready-to-merge, then merge) ----
  const t28 = seedTicket(target, counter, { title: "merge-ok", status: "ready-to-spec", checklist: ["AC-001: Full chain works"] });
  // walk: T06 -> T11 -> T13 -> T18 -> T20 -> T26
  const chain = [
    ["spec-awaiting-human", () => dispatch(target, t28.nn, refineEnvelope(t28.nn, t28.slug, "spec-awaiting-human"))],
    ["ready-to-implement", () => answerGate(target, t28.nn, "approve_refinement", { specVersion: SPEC_VERSION, acVersion: AC_VERSION })],
    ["ready-for-ci", () => dispatch(target, t28.nn, implementEnvelope(t28.nn, t28.slug, false))],
    ["ready-for-review", () => dispatch(target, t28.nn, ciEnvelope(t28.nn, t28.slug, { kind: "T13" }))],
    ["ready-for-verify", () => dispatch(target, t28.nn, reviewEnvelope(t28.nn, t28.slug, "T18"))],
    ["awaiting-human-decision", () => dispatch(target, t28.nn, verifyEnvelope(t28.nn, t28.slug, "T20"))],
    ["ready-to-merge", () => answerGate(target, t28.nn, "ship")],
  ] as const;
  for (const [expected, fn] of chain) {
    const r = fn();
    assert.equal(r.status, 0,
      `T28 chain walk failed at ${expected}: ${r.stderr}`);
    assert.equal(ticketStatus(target, t28), expected,
      `T28 chain walk ended in wrong state at ${expected}`);
  }
  // Read artifact IDs from the chain's audit so the merge record references
  // them exactly (TRANSITION_POLICY.T28 requires every audit artifact to
  // resolve to its recorded event).
  const events = ticketAuditEvents(target, t28);
  const lastReview = [...events].reverse().find((e) => e.transition_id === "T18");
  const lastVerify = [...events].reverse().find((e) => e.transition_id === "T20");
  const lastApproval = [...events].reverse().find((e) => e.transition_id === "T26");
  const t28Ctx = {
    reviewArtifact: (lastReview?.evidence_refs as { artifact_id: string }[] | undefined)?.[0]?.artifact_id,
    verifyArtifact: (lastVerify?.evidence_refs as { artifact_id: string }[] | undefined)?.[0]?.artifact_id,
    approvalArtifact: (lastApproval?.evidence_refs as { artifact_id: string }[] | undefined)?.[0]?.artifact_id,
  };
  results.push(runTransition({
    transition: "T28", phase: "C7",
    ticket: t28, expectedTo: "done",
    fn: () => dispatch(target, t28.nn, mergeEnvelope(t28.nn, t28.slug, "T28", t28Ctx)),
  }));

  // ---- T29 (chain to ready-to-merge, then conflict merge) ----
  const t29 = seedTicket(target, counter, { title: "merge-conflict", status: "ready-to-spec" });
  const t29Chain = [
    ["spec-awaiting-human", () => dispatch(target, t29.nn, refineEnvelope(t29.nn, t29.slug, "spec-awaiting-human"))],
    ["ready-to-implement", () => answerGate(target, t29.nn, "approve_refinement", { specVersion: SPEC_VERSION, acVersion: AC_VERSION })],
    ["ready-for-ci", () => dispatch(target, t29.nn, implementEnvelope(t29.nn, t29.slug, false))],
    ["ready-for-review", () => dispatch(target, t29.nn, ciEnvelope(t29.nn, t29.slug, { kind: "T13" }))],
    ["ready-for-verify", () => dispatch(target, t29.nn, reviewEnvelope(t29.nn, t29.slug, "T18"))],
    ["awaiting-human-decision", () => dispatch(target, t29.nn, verifyEnvelope(t29.nn, t29.slug, "T20"))],
    ["ready-to-merge", () => answerGate(target, t29.nn, "ship")],
  ] as const;
  for (const [expected, fn] of t29Chain) {
    const r = fn();
    assert.equal(r.status, 0,
      `T29 chain walk failed at ${expected}: ${r.stderr}`);
    assert.equal(ticketStatus(target, t29), expected,
      `T29 chain walk ended in wrong state at ${expected}`);
  }
  const t29Events = ticketAuditEvents(target, t29);
  const t29Ctx = {
    reviewArtifact: ([...t29Events].reverse().find((e) => e.transition_id === "T18")?.evidence_refs as { artifact_id: string }[] | undefined)?.[0]?.artifact_id,
    verifyArtifact: ([...t29Events].reverse().find((e) => e.transition_id === "T20")?.evidence_refs as { artifact_id: string }[] | undefined)?.[0]?.artifact_id,
    approvalArtifact: ([...t29Events].reverse().find((e) => e.transition_id === "T26")?.evidence_refs as { artifact_id: string }[] | undefined)?.[0]?.artifact_id,
  };
  results.push(runTransition({
    transition: "T29", phase: "C7",
    ticket: t29, expectedTo: "awaiting-human-decision",
    fn: () => dispatch(target, t29.nn, mergeEnvelope(t29.nn, t29.slug, "T29", t29Ctx)),
  }));

  // ---- Aggregate assertions ----
  // Use the engine's per-ticket flock residue check (matches the smoke):
  // every ticket must end with no .tmp / .lock residue.
  for (const r of results) {
    const ticketPath = join(target, ISSUES_REL, `${r.ticket.nn}-${r.ticket.slug}.md`);
    assert.ok(!existsSync(`${ticketPath}.tmp`),
      `${r.transition}: ${ticketPath}.tmp must be cleaned up`);
    assert.ok(!existsSync(`${ticketPath}.lock`),
      `${r.transition}: ${ticketPath}.lock must be cleaned up`);
  }

  const failed = results.filter((r) => !r.passed);
  if (failed.length > 0) {
    const lines = failed.map((r) =>
      `${r.transition} (${r.phase}) nn=${r.ticket.nn} expected=${r.expectedTo} actual=${r.actualStatus} exit=${r.exitCode}\n  stderr: ${r.stderr.slice(0, 400)}`,
    );
    assert.fail(
      `${failed.length} transition(s) failed:\n${lines.join("\n")}\n\n` +
      `Full results: ${results.length} exercises, ${results.length - failed.length} passed.`,
    );
  }

  // Cleanup the tmpdir.
  rmSync(target, { recursive: true, force: true });
});