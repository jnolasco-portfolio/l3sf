// Ticket 06 seam tests (l3sf-github-tracker) — the GitHub-path Implement seam.
//
// Drives `proposeT11FromGhPath(options)` end-to-end via a `shellOut`
// cassette (mirrors the `refine-github-path.test.ts` and `dispatch-t08.test.ts`
// patterns): cuts the implementation branch off the integration branch tip,
// commits the implementation files, opens PR-B via `gh pr create --base ...
// --head ticket/<NN>-<slug> --body "Closes #<n>. Implements ticket <NN>."
// --title "feat: ticket <NN> v<spec_version>"`, posts the T11 announcement
// Issue comment carrying the PR URL, commit SHA, `spec_version`,
// `acceptance_criteria_version`, the integration-branch base SHA captured at
// PR open, and `operation_id`.
//
// Side-effect sequencing mirror the human-visible order:
//   1. `git rev-parse <integration-branch>` → base SHA
//   2. `git checkout -b ticket/<NN>-<slug> <integration-branch>`
//   3. `git add <files...>`
//   4. `git commit -m "feat(<NN>): <subject>"`
//   5. `git push -u origin ticket/<NN>-<slug>`
//   6. `gh pr create --base <integration-branch> --head ticket/<NN>-<slug>
//      --body '...' --title '...'`
//   7. `gh issue comment <n> --body '<announcement>'`
//
// Each side-effect failure on `git rev-parse`, `git checkout`, `git commit`,
// `git push`, or `gh pr create` is a typed refusal (`kind: "refused"`). The
// T11 envelope must not be returned and no transition can fire on that path.
// The `gh issue comment` post-failure is SOFT (warning), mirroring the T06
// and T08 seams — if the PR exists, the announcement is a nice-to-have
// audit trail.
//
// The T11 envelope's `implement_analysis.commit_sha` is the literal
// implement commit SHA (read from `git rev-parse HEAD` after commit) so the
// orchestrator's T11 transition fires with a valid git SHA — and the
// envelope carries an `output_artifacts` entry of `type: "commit"` whose
// `artifact_id` matches the `commit-<sha>` convention the audit log joins
// against (per `envelope_impl/schemas.ts` preprocess contract).
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  proposeT11FromGhPath,
  type GhImplementShellOut,
} from "../../../lib/engine/seams/implement-github-path.ts";
import type { ImplementEnvelope } from "../../../lib/engine/envelope_impl/schemas.ts";

const TICKET_NUMBER = 6;
const TICKET_SLUG = "gh-tracker-t11-implement-pr";
const TICKET_PATH = `.scratch/l3sf-github-tracker/issues/${TICKET_NUMBER}-${TICKET_SLUG}.md`;
const FEATURE_SLUG = "l3sf-github-tracker";
const BRANCH_NAME = `ticket/${TICKET_NUMBER}-${TICKET_SLUG}`;
const INTEGRATION_BRANCH = "master";
const BASE_SHA = "0123456789abcdef0123456789abcdef01234567";
const COMMIT_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const PR_URL = `https://github.com/acme/widgets/pull/${99}`;
const SPEC_VERSION = "1.0.0";
const AC_VERSION = "1.1.0";
const OPERATION_ID = "op-t11-001";
const ISSUE_NUMBER = 42;
const REPO = "acme/widgets";
const FILES = [
  "lib/example/implemented.ts",
  "tests/example/implemented.test.ts",
];
const COMMIT_SUBJECT = `implement ticket ${TICKET_NUMBER}: feature`;

/** Cassette builder. Returns stdout for each command. */
function makeCassette(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn: GhImplementShellOut = async (cmd) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

/** Happy-path cassette: every command succeeds and returns the expected stdout. */
function happyPathCassette(): (cmd: string) => string {
  return (cmd: string): string => {
    if (/^git rev-parse /.test(cmd) && !/HEAD$/.test(cmd) && cmd.includes(INTEGRATION_BRANCH)) {
      return BASE_SHA + "\n";
    }
    if (/^git rev-parse HEAD$/.test(cmd)) {
      return COMMIT_SHA + "\n";
    }
    if (/^git checkout -b /.test(cmd)) return "";
    if (/^git add /.test(cmd)) return "";
    if (/^git commit /.test(cmd)) return "";
    if (/^git push /.test(cmd)) return "";
    if (/^gh pr create /.test(cmd)) {
      return JSON.stringify({
        url: PR_URL,
        number: 99,
      }) + "\n";
    }
    if (/^gh issue comment /.test(cmd)) return "";
    return "";
  };
}

function baseOptions(opts?: {
  shellOut?: GhImplementShellOut;
  operationId?: string;
  files?: readonly string[];
  commitSubject?: string;
  specVersion?: string;
  acceptanceCriteriaVersion?: string;
  expectedSpecVersion?: string;
  expectedAcceptanceCriteriaVersion?: string;
}) {
  return {
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    ticketNumber: TICKET_NUMBER,
    ticketSlug: TICKET_SLUG,
    ticketPath: TICKET_PATH,
    files: opts?.files ?? FILES,
    commitSubject: opts?.commitSubject ?? COMMIT_SUBJECT,
    specVersion: opts?.specVersion ?? SPEC_VERSION,
    acceptanceCriteriaVersion: opts?.acceptanceCriteriaVersion ?? AC_VERSION,
    integrationBranch: INTEGRATION_BRANCH,
    operationId: opts?.operationId ?? OPERATION_ID,
    expectedSpecVersion: opts?.expectedSpecVersion,
    expectedAcceptanceCriteriaVersion: opts?.expectedAcceptanceCriteriaVersion,
    shellOut: opts?.shellOut ?? (async (cmd) => ({ stdout: happyPathCassette()(cmd) })),
  };
}

test("implement-github-path: applied result has the full happy-path command sequence", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  const result = await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  // 1. base SHA capture, 2. checkout impl branch, 3. add files,
  // 4. commit, 5. rev-parse HEAD (commit SHA recovery), 6. push,
  // 7. gh pr create, 8. gh issue comment.
  assert.equal(recorded.length, 8, `expected 8 commands; got: ${recorded.join("\n")}`);

  // 1. base SHA capture.
  assert.match(recorded[0] ?? "", new RegExp(`^git rev-parse ${INTEGRATION_BRANCH}$`));

  // 2. branch cut from integration branch tip.
  assert.match(
    recorded[1] ?? "",
    new RegExp(`^git checkout -b ${BRANCH_NAME.replace(/\//g, "\\/")} ${INTEGRATION_BRANCH}$`),
  );

  // 3. stage every implementation file.
  assert.match(
    recorded[2] ?? "",
    new RegExp(`^git add ${FILES[0]!.replace(/\./g, "\\.").replace(/\//g, "\\/")} ${FILES[1]!.replace(/\./g, "\\.").replace(/\//g, "\\/")}$`),
  );

  // 4. commit the implementation.
  assert.match(recorded[3] ?? "", /^git commit -m /);

  // 5. recover the literal commit SHA via `git rev-parse HEAD`.
  assert.match(recorded[4] ?? "", /^git rev-parse HEAD$/);

  // 6. push the implementation branch.
  assert.match(recorded[5] ?? "", new RegExp(`^git push -u origin ${BRANCH_NAME.replace(/\//g, "\\/")}$`));

  // 7. open PR-B.
  const prCreateCmd = recorded[6] ?? "";
  assert.match(prCreateCmd, /^gh pr create /);
  assert.match(prCreateCmd, new RegExp(`--base ${INTEGRATION_BRANCH} `));
  assert.match(prCreateCmd, new RegExp(`--head ${BRANCH_NAME.replace(/\//g, "\\/")} `));
  assert.match(prCreateCmd, /--body /);
  assert.match(prCreateCmd, /--title /);

  // 8. T11 announcement Issue comment.
  assert.match(recorded[7] ?? "", new RegExp(`^gh issue comment --repo ${REPO.replace(/\//g, "\\/")} ${ISSUE_NUMBER} --body `));
});

test("implement-github-path: gh pr create body and title use the ticket-mandated strings", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  const prCmd = recorded[6] ?? "";
  const bodyMatch = /--body\s+'(.*)'\s+--title\s+'(.*)'$/s.exec(prCmd);
  assert.ok(bodyMatch !== null, `expected --body 'X' --title 'Y' suffix, got: ${prCmd}`);
  const body = bodyMatch?.[1] ?? "";
  const title = bodyMatch?.[2] ?? "";

  // Per ticket body: `Closes #<issue-number>. Implements ticket <NN>.`
  assert.equal(body, `Closes #${ISSUE_NUMBER}. Implements ticket ${TICKET_NUMBER}.`);
  // Per ticket body: `feat: ticket <NN> v<spec_version>`.
  assert.equal(title, `feat: ticket ${TICKET_NUMBER} v${SPEC_VERSION}`);
});

test("implement-github-path: applied result exposes PR URL + commit SHA + base SHA + branch name", async () => {
  const result = await proposeT11FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.prUrl, PR_URL);
  assert.equal(result.commitSha, COMMIT_SHA);
  assert.equal(result.baseSha, BASE_SHA);
  assert.equal(result.implementationBranch, BRANCH_NAME);
});

test("implement-github-path: T11 envelope is an implement envelope with implement_analysis populated", async () => {
  const result = await proposeT11FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  const envelope = result.envelope as ImplementEnvelope;
  assert.equal(envelope.kind, "implement");
  // The T11 envelope's `implement_analysis.commit_sha` is the literal SHA.
  assert.equal(envelope.implement_analysis.commit_sha, COMMIT_SHA);
  assert.equal(envelope.implement_analysis.spec_version, SPEC_VERSION);
  assert.equal(envelope.implement_analysis.acceptance_criteria_version, AC_VERSION);
  assert.equal(envelope.implement_analysis.scope_change, false);
  assert.equal(envelope.implement_analysis.scope_change_reason, null);
  // Envelope metadata.
  assert.equal(envelope.operation_id, OPERATION_ID);
  assert.equal(envelope.ticket_id, TICKET_PATH);
  assert.equal(envelope.proposed_state, "ready-for-ci");
  assert.equal(envelope.current_state_observed, "ready-to-implement");
});

test("implement-github-path: T11 envelope carries a commit output_artifact matching commit-<sha>", async () => {
  const result = await proposeT11FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  const envelope = result.envelope as ImplementEnvelope;
  // The commit artifact joins the audit log via `commit-<sha>` (see
  // envelope_impl/schemas.ts preprocess contract).
  const commitArtifacts = envelope.output_artifacts.filter((a) =>
    a.artifact_id === `commit-${COMMIT_SHA}`,
  );
  assert.equal(
    commitArtifacts.length,
    1,
    `expected exactly one commit artifact id 'commit-${COMMIT_SHA}'; got ${JSON.stringify(envelope.output_artifacts)}`,
  );
});

test("implement-github-path: T11 envelope carries at least one evidence_ref pointing to the commit artifact", async () => {
  const result = await proposeT11FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  const envelope = result.envelope as ImplementEnvelope;
  assert.ok(
    envelope.evidence_refs.some((ref) => ref.artifact_id === `commit-${COMMIT_SHA}`),
    `evidence_refs must include commit-${COMMIT_SHA}; got ${JSON.stringify(envelope.evidence_refs)}`,
  );
});

test("implement-github-path: T11 Issue comment body carries PR URL, commit SHA, versions, base SHA, operation_id", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  const commentCmd = recorded[7] ?? "";
  const bodyMatch = /--body\s+'(.*)'$/s.exec(commentCmd);
  assert.ok(bodyMatch !== null, `expected --body '<comment>' suffix, got: ${commentCmd}`);
  const body = bodyMatch?.[1] ?? "";

  // T-number first.
  assert.match(body, /\bT11\b/, `body must contain T11: ${body}`);
  // PR URL.
  assert.match(body, new RegExp(PR_URL.replace(/\//g, "\\/")), `body must contain PR URL: ${body}`);
  // Commit SHA.
  assert.match(body, new RegExp(`\\b${COMMIT_SHA}\\b`), `body must contain commit_sha: ${body}`);
  // Versions.
  assert.match(body, new RegExp(`\\b${SPEC_VERSION}\\b`), `body must contain spec_version: ${body}`);
  assert.match(body, new RegExp(`\\b${AC_VERSION}\\b`), `body must contain acceptance_criteria_version: ${body}`);
  // Base SHA.
  assert.match(body, new RegExp(`\\b${BASE_SHA}\\b`), `body must contain base SHA: ${body}`);
  // Operation id.
  assert.match(body, new RegExp(`\\b${OPERATION_ID}\\b`), `body must contain operation_id: ${body}`);
});

test("implement-github-path: T11 comment body contains branch name and ticket number for audit traceability", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  const commentCmd = recorded[7] ?? "";
  const bodyMatch = /--body\s+'(.*)'$/s.exec(commentCmd);
  assert.ok(bodyMatch !== null);
  const body = bodyMatch?.[1] ?? "";
  assert.match(body, new RegExp(BRANCH_NAME.replace(/\//g, "\\/")));
  assert.match(body, new RegExp(`\\b${TICKET_NUMBER}\\b`));
});

test("implement-github-path: gh pr create failure is a typed refusal — no envelope returned, no comment posted", async () => {
  // All succeeds EXCEPT the gh pr create call, which exits non-zero.
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^gh pr create /.test(cmd)) {
      throw new Error(
        "gh: error creating pull request: requested URL could not be processed (HTTP 422)",
      );
    }
    return happyPathCassette()(cmd);
  });

  const result = await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /gh pr create/i);
  // The Issue comment MUST NOT have been posted on the refused path.
  const commentCmdCount = recorded.filter((cmd) => /^gh issue comment /.test(cmd)).length;
  assert.equal(commentCmdCount, 0, `gh issue comment MUST NOT be posted on refused path; recorded: ${recorded.join("\n")}`);
});

test("implement-github-path: git rev-parse (integration branch) failure is a typed refusal", async () => {
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^git rev-parse /.test(cmd) && cmd.includes(INTEGRATION_BRANCH)) {
      throw new Error("fatal: ambiguous argument 'master'");
    }
    return "";
  });

  const result = await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /git rev-parse|master/);
  // No other side-effect fires when base SHA capture fails.
  assert.equal(recorded.length, 1);
});

test("implement-github-path: git checkout -b failure is a typed refusal — no commit, no PR, no comment", async () => {
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^git rev-parse /.test(cmd) && cmd.includes(INTEGRATION_BRANCH)) return BASE_SHA + "\n";
    if (/^git checkout -b /.test(cmd)) {
      throw new Error(`fatal: a branch named ${BRANCH_NAME} already exists`);
    }
    return "";
  });

  const result = await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /git checkout|branch/);
  // No add/commit/push/pr/comment fired.
  assert.equal(recorded.length, 2);
});

test("implement-github-path: git push failure is a typed refusal — no PR opened, no comment", async () => {
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^git rev-parse /.test(cmd) && cmd.includes(INTEGRATION_BRANCH)) return BASE_SHA + "\n";
    if (/^git rev-parse HEAD$/.test(cmd)) return COMMIT_SHA + "\n";
    if (/^git commit /.test(cmd)) return "";
    if (/^git push /.test(cmd)) {
      throw new Error("error: failed to push some refs to 'origin'");
    }
    return "";
  });

  const result = await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /git push|push/);
  // The refusal fires before PR open or comment.
  const prCount = recorded.filter((cmd) => /^gh pr create /.test(cmd)).length;
  const commentCount = recorded.filter((cmd) => /^gh issue comment /.test(cmd)).length;
  assert.equal(prCount, 0);
  assert.equal(commentCount, 0);
});

test("implement-github-path: spec_version mismatch with caller's expected version is a typed refusal", async () => {
  // The seam accepts spec_version from the caller; when expectedSpecVersion
  // is provided and disagrees, the seam refuses (the audit anchor would
  // otherwise record a version the spec never declared — same contract
  // the T06 seam enforces).
  const result = await proposeT11FromGhPath(
    baseOptions({
      specVersion: "1.0.0",
      expectedSpecVersion: "9.9.9",
    }),
  );

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /version mismatch/i);
});

test("implement-github-path: gh issue comment post failure is SOFT — applied result still returned, warning recorded", async () => {
  // All succeeds except the final gh issue comment, mirroring T06/T08's
  // soft-fail policy on the audit-anchor post.
  const { fn } = makeCassette((cmd) => {
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    return happyPathCassette()(cmd);
  });

  const result = await proposeT11FromGhPath(baseOptions({ shellOut: fn }));
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0] ?? "", /issue comment post failed/i);
});

test("implement-github-path: gh pr create JSON parse failure is a typed refusal", async () => {
  // gh pr create returns success-like output but it's not the JSON the
  // seam expects to parse (e.g. an unexpected help message).
  const { fn } = makeCassette((cmd) => {
    if (/^gh pr create /.test(cmd)) {
      return "Usage: gh pr create [...]";
    }
    return happyPathCassette()(cmd);
  });

  const result = await proposeT11FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /gh pr create|JSON|parse/i);
});

test("implement-github-path: commit subject uses caller's subject verbatim", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  await proposeT11FromGhPath(
    baseOptions({ shellOut: fn, commitSubject: "feat: my custom subject" }),
  );

  const commitCmd = recorded[3] ?? "";
  assert.match(commitCmd, /feat: my custom subject/);
});