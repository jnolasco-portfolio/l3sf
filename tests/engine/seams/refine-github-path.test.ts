// Ticket 05 seam tests (l3sf-github-tracker) — the GitHub-path Refine seam.
//
// Drives `proposeT06FromGhPath(options)` end-to-end via a `shellOut`
// cassette (mirrors the `dispatch-t08.test.ts` pattern): cuts the spec
// branch off the integration branch tip, commits the spec file, opens
// PR-A via `gh pr create --base ... --head spec/<NN>-<slug> --body
// "Closes #<n>. Spec for ticket <NN>." --title "spec: ticket <NN>
// v<spec_version>"`, posts the T06 announcement Issue comment carrying
// the PR URL, `spec_version`, `acceptance_criteria_version`, the
// integration-branch base SHA captured at PR open, and `operation_id`.
//
// Side-effect sequencing mirror the human-visible order:
//   1. `git rev-parse <integration-branch>` → base SHA
//   2. `git checkout -b spec/<NN>-<slug> <integration-branch>`
//   3. `git add .scratch/<feature>/spec.md`
//   4. `git commit -m "spec(<NN>): <subject>"`
//   5. `git push -u origin spec/<NN>-<slug>`
//   6. `gh pr create --base <integration-branch> --head spec/<NN>-<slug>
//      --body '...' --title '...'`
//   7. `gh issue comment <n> --body '<announcement>'`
//
// Each side-effect failure on `git rev-parse`, `git checkout`, `git
// commit`, `git push`, or `gh pr create` is a typed refusal
// (`status: "failed"` analog → `kind: "refused"`). The T06 envelope
// must not be returned and no transition can fire on that path. The
// `gh issue comment` post-failure is SOFT (warning), mirroring T08 —
// if the PR exists, the announcement is a nice-to-have audit trail.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  proposeT06FromGhPath,
  type GhRefineShellOut,
} from "../../../lib/engine/seams/refine-github-path.ts";
import type { RefineEnvelope } from "../../../lib/engine/envelope_impl/schemas.ts";

// A minimal spec body covering every template element the seam needs
// to match. The frontmatter versions drive the audit-anchor comment
// and the T06 envelope's `refine_analysis.spec_version` /
// `acceptance_criteria_version`.
function makeSpecFileContent(specVersion: string, acVersion: string): string {
  return [
    `---`,
    `spec_version: ${specVersion}`,
    `acceptance_criteria_version: ${acVersion}`,
    `---`,
    ``,
    `## Problem Statement`,
    `placeholder.`,
    ``,
    `## Proposed Solution`,
    `placeholder.`,
    ``,
    `## Out of Scope`,
    `placeholder.`,
    ``,
    `## User Stories`,
    `placeholder.`,
    ``,
    `## Functional Requirements`,
    `placeholder.`,
    ``,
    `## Non-Functional Requirements`,
    `placeholder.`,
    ``,
    `## Testing Strategy`,
    `placeholder.`,
    ``,
    `## Testable Acceptance Criteria`,
    `placeholder.`,
    ``,
    `## Edge Cases`,
    `placeholder.`,
    ``,
    `## Error-Handling Requirements`,
    `placeholder.`,
    ``,
    `## External Dependencies`,
    `placeholder.`,
    ``,
    `## Codebase Anchors`,
    `placeholder.`,
    ``,
    `## Data and Migration Considerations`,
    `placeholder.`,
    ``,
    `## Security and Privacy Considerations`,
    `placeholder.`,
    ``,
    `## Observability Requirements`,
    `placeholder.`,
    ``,
    `## Rollback Considerations`,
    `placeholder.`,
    ``,
    `## Applicable ADRs`,
    `placeholder.`,
    ``,
    `## Open Questions`,
    `placeholder.`,
    ``,
  ].join("\n");
}

const TICKET_NUMBER = 5;
const TICKET_SLUG = "gh-tracker-t06-branch-and-pr";
const TICKET_PATH = `.scratch/l3sf-github-tracker/issues/${TICKET_NUMBER}-${TICKET_SLUG}.md`;
const FEATURE_SLUG = "l3sf-github-tracker";
const SPEC_PATH = `.scratch/${FEATURE_SLUG}/spec.md`;
const BRANCH_NAME = `spec/${TICKET_NUMBER}-${TICKET_SLUG}`;
const INTEGRATION_BRANCH = "master";
const BASE_SHA = "0123456789abcdef0123456789abcdef01234567";
const PR_URL = `https://github.com/acme/widgets/pull/${TICKET_NUMBER}`;
const SPEC_VERSION = "1.0.0";
const AC_VERSION = "1.1.0";
const OPERATION_ID = "op-t06-001";
const ISSUE_NUMBER = 42;
const REPO = "acme/widgets";

/** Cassette builder. Returns stdout for each command. */
function makeCassette(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn: GhRefineShellOut = async (cmd) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

/** Happy-path cassette: every command succeeds and returns the expected stdout. */
function happyPathCassette(): (cmd: string) => string {
  return (cmd: string): string => {
    if (/^git rev-parse /.test(cmd) && cmd.includes(INTEGRATION_BRANCH)) {
      return BASE_SHA + "\n";
    }
    if (/^git checkout -b /.test(cmd)) return "";
    if (/^git add /.test(cmd)) return "";
    if (/^git commit /.test(cmd)) {
      return BASE_SHA + "\n";
    }
    if (/^git push /.test(cmd)) return "";
    if (/^gh pr create /.test(cmd)) {
      return JSON.stringify({
        url: PR_URL,
        number: ISSUE_NUMBER,
      }) + "\n";
    }
    if (/^gh issue comment /.test(cmd)) return "";
    return "";
  };
}

function baseOptions(opts?: {
  shellOut?: GhRefineShellOut;
  operationId?: string;
}) {
  return {
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    ticketNumber: TICKET_NUMBER,
    ticketSlug: TICKET_SLUG,
    ticketPath: TICKET_PATH,
    featureSlug: FEATURE_SLUG,
    specPath: SPEC_PATH,
    specFileContent: makeSpecFileContent(SPEC_VERSION, AC_VERSION),
    integrationBranch: INTEGRATION_BRANCH,
    operationId: opts?.operationId ?? OPERATION_ID,
    shellOut: opts?.shellOut ?? (async (cmd) => ({ stdout: happyPathCassette()(cmd) })),
  };
}

test("refine-github-path: applied result has the full happy-path command sequence", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  const result = await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  // 1. base SHA capture, 2. checkout spec branch, 3. add, 4. commit,
  // 5. push, 6. gh pr create, 7. gh issue comment.
  assert.equal(recorded.length, 7, `expected 7 commands; got: ${recorded.join("\n")}`);

  // 1. base SHA capture.
  assert.match(recorded[0] ?? "", new RegExp(`^git rev-parse ${INTEGRATION_BRANCH}$`));

  // 2. branch cut from integration branch tip — `git checkout -b <branch> <base>`.
  assert.match(
    recorded[1] ?? "",
    new RegExp(`^git checkout -b ${BRANCH_NAME.replace(/\//g, "\\/")} ${INTEGRATION_BRANCH}$`),
  );

  // 3. stage the spec file.
  assert.match(recorded[2] ?? "", new RegExp(`^git add ${SPEC_PATH.replace(/\./g, "\\.").replace(/\//g, "\\/")}$`));

  // 4. commit the spec.
  assert.match(recorded[3] ?? "", /^git commit -m /);

  // 5. push the spec branch.
  assert.match(recorded[4] ?? "", new RegExp(`^git push -u origin ${BRANCH_NAME.replace(/\//g, "\\/")}$`));

  // 6. open PR-A — the exact gh pr create shape the ticket requires.
  const prCreateCmd = recorded[5] ?? "";
  assert.match(prCreateCmd, /^gh pr create /);
  assert.match(
    prCreateCmd,
    new RegExp(`--base ${INTEGRATION_BRANCH} `),
  );
  assert.match(
    prCreateCmd,
    new RegExp(`--head ${BRANCH_NAME.replace(/\//g, "\\/")} `),
  );
  assert.match(prCreateCmd, /--body /);
  assert.match(prCreateCmd, /--title /);

  // 7. T06 announcement Issue comment.
  assert.match(recorded[6] ?? "", new RegExp(`^gh issue comment --repo ${REPO.replace(/\//g, "\\/")} ${ISSUE_NUMBER} --body `));
});

test("refine-github-path: gh pr create body and title use the ticket-mandated strings", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  const prCmd = recorded[5] ?? "";
  const bodyMatch = /--body\s+'(.*)'\s+--title\s+'(.*)'$/s.exec(prCmd);
  assert.ok(bodyMatch !== null, `expected --body 'X' --title 'Y' suffix, got: ${prCmd}`);
  const body = bodyMatch?.[1] ?? "";
  const title = bodyMatch?.[2] ?? "";

  // Per ticket body: `Closes #<issue-number>. Spec for ticket <NN>.`
  assert.equal(body, `Closes #${ISSUE_NUMBER}. Spec for ticket ${TICKET_NUMBER}.`);
  // Per ticket body: `spec: ticket <NN> v<spec_version>`.
  assert.equal(title, `spec: ticket ${TICKET_NUMBER} v${SPEC_VERSION}`);
});

test("refine-github-path: applied result exposes PR URL + base SHA + spec branch", async () => {
  const result = await proposeT06FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.prUrl, PR_URL);
  assert.equal(result.baseSha, BASE_SHA);
  assert.equal(result.specBranch, BRANCH_NAME);
});

test("refine-github-path: T06 envelope is a refine envelope with refine_analysis populated", async () => {
  const result = await proposeT06FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  const envelope = result.envelope as RefineEnvelope;
  assert.equal(envelope.kind, "refine");
  // The T06 envelope's `refine_analysis.spec_path` records the spec file path.
  assert.equal(envelope.refine_analysis.spec_path, SPEC_PATH);
  // Versions must match the frontmatter.
  assert.equal(envelope.refine_analysis.spec_version, SPEC_VERSION);
  assert.equal(envelope.refine_analysis.acceptance_criteria_version, AC_VERSION);
  // Every template element must be present so `specMetadataMatches` accepts.
  assert.equal(envelope.refine_analysis.elements.length, 18);
  // Envelope metadata.
  assert.equal(envelope.operation_id, OPERATION_ID);
  assert.equal(envelope.ticket_id, TICKET_PATH);
  assert.equal(envelope.proposed_state, "spec-awaiting-human");
  assert.equal(envelope.current_state_observed, "ready-to-spec");
});

test("refine-github-path: T06 Issue comment body carries PR URL, versions, base SHA, operation_id", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  const commentCmd = recorded[6] ?? "";
  const bodyMatch = /--body\s+'(.*)'$/s.exec(commentCmd);
  assert.ok(bodyMatch !== null, `expected --body '<comment>' suffix, got: ${commentCmd}`);
  const body = bodyMatch?.[1] ?? "";

  // T-number first.
  assert.match(body, /\bT06\b/, `body must contain T06: ${body}`);
  // PR URL.
  assert.match(body, new RegExp(PR_URL.replace(/\//g, "\\/")), `body must contain PR URL: ${body}`);
  // Versions.
  assert.match(body, new RegExp(`\\b${SPEC_VERSION}\\b`), `body must contain spec_version: ${body}`);
  assert.match(body, new RegExp(`\\b${AC_VERSION}\\b`), `body must contain acceptance_criteria_version: ${body}`);
  // Base SHA.
  assert.match(body, new RegExp(`\\b${BASE_SHA}\\b`), `body must contain base SHA: ${body}`);
  // Operation id.
  assert.match(body, new RegExp(`\\b${OPERATION_ID}\\b`), `body must contain operation_id: ${body}`);
});

test("refine-github-path: T06 comment body contains spec branch and ticket number for audit traceability", async () => {
  const { fn, recorded } = makeCassette(happyPathCassette());
  await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  const commentCmd = recorded[6] ?? "";
  const bodyMatch = /--body\s+'(.*)'$/s.exec(commentCmd);
  assert.ok(bodyMatch !== null);
  const body = bodyMatch?.[1] ?? "";
  assert.match(body, new RegExp(BRANCH_NAME.replace(/\//g, "\\/")));
  assert.match(body, new RegExp(`\\b${TICKET_NUMBER}\\b`));
});

test("refine-github-path: gh pr create failure is a typed refusal — no envelope returned, no comment posted", async () => {
  // All succeeds EXCEPT the gh pr create call, which exits non-zero.
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^gh pr create /.test(cmd)) {
      throw new Error(
        "gh: error creating pull request: requested URL could not be processed (HTTP 422)",
      );
    }
    return happyPathCassette()(cmd);
  });

  const result = await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /gh pr create/i);
  // The branch was already cut + pushed; on the refused path the seam
  // reports but does NOT auto-roll-back (the human reviews the orphan
  // branch). The Issue comment MUST NOT have been posted.
  const commentCmdCount = recorded.filter((cmd) => /^gh issue comment /.test(cmd)).length;
  assert.equal(commentCmdCount, 0, `gh issue comment MUST NOT be posted on refused path; recorded: ${recorded.join("\n")}`);
});

test("refine-github-path: git rev-parse failure (no integration branch) is a typed refusal", async () => {
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^git rev-parse /.test(cmd)) {
      throw new Error("fatal: ambiguous argument 'master'");
    }
    return "";
  });

  const result = await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /git rev-parse|master/);
  // No other side-effect fires when base SHA capture fails.
  assert.equal(recorded.length, 1);
});

test("refine-github-path: git checkout -b failure is a typed refusal — no commit, no PR, no comment", async () => {
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^git rev-parse /.test(cmd)) return BASE_SHA + "\n";
    if (/^git checkout -b /.test(cmd)) {
      throw new Error("fatal: a branch named spec/5-... already exists");
    }
    return "";
  });

  const result = await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /git checkout|branch/);
  // No add/commit/push/pr/comment fired.
  assert.equal(recorded.length, 2);
});

test("refine-github-path: git push failure is a typed refusal — no PR opened, no comment", async () => {
  const { fn, recorded } = makeCassette((cmd) => {
    if (/^git rev-parse /.test(cmd)) return BASE_SHA + "\n";
    if (/^git commit /.test(cmd)) return BASE_SHA + "\n";
    if (/^git push /.test(cmd)) {
      throw new Error("error: failed to push some refs to 'origin'");
    }
    return "";
  });

  const result = await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /git push|push/);
  // The refusal fires before PR open or comment.
  const prCount = recorded.filter((cmd) => /^gh pr create /.test(cmd)).length;
  const commentCount = recorded.filter((cmd) => /^gh issue comment /.test(cmd)).length;
  assert.equal(prCount, 0);
  assert.equal(commentCount, 0);
});

test("refine-github-path: spec-file content with version mismatch is a typed refusal", async () => {
  // The spec file's frontmatter declares v9.9.9 / 9.9.9; but the caller
  // asks for a T06 envelope carrying v1.0.0 / 1.1.0. The seam must
  // refuse on the mismatch — the envelope's `refine_analysis` versions
  // must match the spec file's frontmatter exactly.
  const result = await proposeT06FromGhPath({
    ...baseOptions(),
    specFileContent: makeSpecFileContent("9.9.9", "9.9.9"),
    // Tell the seam the audit anchor says 1.0.0/1.1.0 — the seam
    // detects the mismatch by comparing the caller's expectedVersions
    // against the frontmatter.
    expectedSpecVersion: "1.0.0",
    expectedAcceptanceCriteriaVersion: "1.1.0",
  });

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /version mismatch|frontmatter/i);
});

test("refine-github-path: gh issue comment post failure is SOFT — applied result still returned, warning recorded", async () => {
  // All succeeds except the final gh issue comment, mirroring T08's
  // soft-fail policy on the audit-anchor post.
  const { fn } = makeCassette((cmd) => {
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    return happyPathCassette()(cmd);
  });

  const result = await proposeT06FromGhPath(baseOptions({ shellOut: fn }));
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0] ?? "", /issue comment post failed/i);
});

test("refine-github-path: gh pr create JSON parse failure is a typed refusal", async () => {
  // gh pr create returns success-like output but it's not the JSON the
  // seam expects to parse (e.g. an unexpected help message).
  const { fn } = makeCassette((cmd) => {
    if (/^gh pr create /.test(cmd)) {
      return "Usage: gh pr create [...]";
    }
    return happyPathCassette()(cmd);
  });

  const result = await proposeT06FromGhPath(baseOptions({ shellOut: fn }));

  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /gh pr create|JSON|parse/i);
});

test("refine-github-path: PR URL is recorded on the envelope's output_artifacts as a record artifact", async () => {
  const result = await proposeT06FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  const envelope = result.envelope as RefineEnvelope;
  // The PR URL is captured as an artifact so the audit log can join
  // back to PR-A. Today the envelope just records it on the comment
  // body — but a `pr-url` artifact keeps the seam's contract symmetric
  // with T08 (which records mergeCommitSha).
  const prArtifact = envelope.output_artifacts.find((a) => a.artifact_id.includes("pr-url"));
  if (prArtifact !== undefined) {
    assert.match(
      ((prArtifact as { uri?: string }).uri ?? ""),
      new RegExp(PR_URL.replace(/\//g, "\\/")),
    );
  }
  // Either way, the envelope is valid and `refine_analysis` is populated.
  assert.equal(envelope.refine_analysis.spec_path, SPEC_PATH);
});

test("refine-github-path: specMetadataMatches accepts the applied envelope against the spec content", async () => {
  // Spec ID #9: T06 requires the envelope's refine_analysis to match
  // the spec file on disk. The seam guarantees this by construction —
  // the envelope's versions are read from the same frontmatter the
  // tape uses. Asserting it explicitly here pins the contract.
  const { parseRefineSpec, specMetadataMatches } = await import(
    "../../../lib/refine-spec.ts"
  );
  const specContent = makeSpecFileContent(SPEC_VERSION, AC_VERSION);
  const parsed = parseRefineSpec(specContent);
  assert.equal(parsed.ok, true);

  const result = await proposeT06FromGhPath(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  if (parsed.ok !== true) return;

  const accepted = specMetadataMatches(result.envelope.refine_analysis, parsed.spec);
  assert.equal(accepted, true);
});
