// Ticket 20 seam tests — the shared `gh issue comment` write seam
// (`github-tracker-comment.ts`) and the GH-tracker production runtime
// for `l3sf answer-gate` (`lib/intake-runtime-github.ts`).
//
// The shared seam replaces the inline `gh issue comment --repo ...
// --body '...'` shell invocation that the dispatch arms (tickets
// 02/03/04/06/07/08/09/10) currently duplicate. This ticket ships
// only the seam + the runtime; refactoring the dispatch arms to
// consume the shared seam is a follow-up (out of scope).
//
// The runtime mirrors `lib/intake-runtime.ts`'s `runProductionIntake`
// for the GH-tracker path: look up the ticket by issue number, render
// the menu (ticket 19), run `answerGateUnderLock` for the typed
// transition, post the audit-anchor comment via the shared seam.
// Comment-post failure is SOFT (transition still applies).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  postGhIssueComment,
  buildGhIssueCommentCommand,
  shellEscape,
} from "../../../lib/engine/seams/github-tracker-comment.ts";
import {
  runProductionAnswerGate,
  type ProductionAnswerGateOptions,
} from "../../../lib/intake-runtime-github.ts";

// --- fixture ticket helper ----------------------------------------------------

/**
 * Build a fixture ticket file at a human-gate state (`spec-awaiting-human`)
 * inside a temp working dir. The runtime reads the local file (to mutate
 * it via `answerGateUnderLock`); the tests can't depend on a real ticket
 * in `.scratch/` because those are at terminal `done` states.
 */
const tempDirs: string[] = [];
function makeFixtureTicketDir(): { cwd: string; cleanup: () => void } {
  const cwd = mkdtempSync(join(tmpdir(), "l3sf-gh-answer-gate-"));
  tempDirs.push(cwd);
  const issuesDir = join(cwd, ".scratch", "l3sf-github-tracker", "issues");
  mkdirSync(issuesDir, { recursive: true });
  const ticketPath = ".scratch/l3sf-github-tracker/issues/02-gh-tracker-t08-merge.md";
  writeFileSync(
    join(cwd, ticketPath),
    [
      "# 02: GitHub tracker — T08 from PR-A merge",
      "",
      "Status: spec-awaiting-human",
      "",
      "- [ ] AC 1",
      "",
      "## Audit",
      "",
      // Empty audit section matches the ticket shape the runtime
      // observes on first dispatch tick: no events yet, transitions
      // are appended by the locked path. `parseAuditLog` accepts the
      // empty section without issues; it does NOT tolerate a
      // `## Comments` block after `## Audit` (the audit parser tries
      // to JSON.parse every line and would record `## Comments` as a
      // malformed event). The runtime doesn't read `## Comments`, so
      // omitting it here is correct.
      "",
    ].join("\n"),
  );
  return { cwd, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}
function globalCleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

// --- shared seam --------------------------------------------------------------

const REPO = "acme/widgets";
const ISSUE_NUMBER = 42;
const BODY = "[T08] approve_refinement\nspec_version: 1.0.0\n";

test("github-tracker-comment: shellEscape single-quotes a string with no special chars", () => {
  assert.equal(shellEscape("hello"), "'hello'");
});

test("github-tracker-comment: shellEscape escapes embedded single quotes", () => {
  // Posix single-quote escape: 'foo'\''bar' for foo'bar.
  assert.equal(shellEscape("foo'bar"), "'foo'\\''bar'");
});

test("github-tracker-comment: buildGhIssueCommentCommand uses the canonical gh invocation", () => {
  const cmd = buildGhIssueCommentCommand({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    body: BODY,
  });
  assert.equal(
    cmd,
    `gh issue comment --repo ${REPO} ${ISSUE_NUMBER} --body ${shellEscape(BODY)}`,
  );
});

test("github-tracker-comment: postGhIssueComment happy path returns ok=true and records the command", async () => {
  const recorded: string[] = [];
  const shellOut = async (cmd: string) => {
    recorded.push(cmd);
    return { stdout: "" };
  };
  const result = await postGhIssueComment({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    body: BODY,
    shellOut,
  });
  assert.equal(result.ok, true);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0], buildGhIssueCommentCommand({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    body: BODY,
  }));
});

test("github-tracker-comment: postGhIssueComment soft-fails when shellOut throws (default mode)", async () => {
  const shellOut = async () => {
    throw new Error("gh: not authenticated");
  };
  const result = await postGhIssueComment({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    body: BODY,
    shellOut,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.reason, /gh: not authenticated/);
});

test("github-tracker-comment: postGhIssueComment strict mode re-throws (caller decides)", async () => {
  const shellOut = async () => {
    throw new Error("gh: not authenticated");
  };
  await assert.rejects(
    () => postGhIssueComment({
      issueNumber: ISSUE_NUMBER,
      repo: REPO,
      body: BODY,
      shellOut,
      mode: "strict",
    }),
    /gh: not authenticated/,
  );
});

// --- production runtime --------------------------------------------------------

function makeShellOut(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

/**
 * Build a recording shellOut whose replies cover the GH runtime's reads:
 *  - `gh issue view --json title,body,number <n>`  (Issue context lookup)
 *  - `gh pr view --json url,headRefOid`             (PR URL lookup)
 *  - `gh issue comment --repo ...`                  (audit-anchor post)
 *
 * The ticket-path argument is the absolute path of the local ticket file
 * that backs the GH-tracked issue; the runtime reads it via the file
 * system (NOT through the cassette) to populate the typed transition.
 */
function buildRuntimeStdoutFor(opts: {
  issueNumber: number;
  repo: string;
  prUrl: string;
  headSha: string;
  issueBody: string;
  issueTitle: string;
}) {
  return (cmd: string): string => {
    // The runtime's commands have `--repo` between `gh <verb>` and
    // `--json`; a substring match (not anchored on `gh issue view
    // --json --`) is correct.
    if (/^gh issue view /.test(cmd) && /--json/.test(cmd)) {
      return JSON.stringify({
        title: opts.issueTitle,
        body: opts.issueBody,
        number: opts.issueNumber,
      });
    }
    if (/^gh pr view /.test(cmd) && /--json url,headRefOid/.test(cmd)) {
      return JSON.stringify({
        url: opts.prUrl,
        headRefOid: opts.headSha,
      });
    }
    // gh issue comment — return empty stdout (success).
    if (/^gh issue comment /.test(cmd)) return "";
    return "";
  };
}

const HEAD_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const PR_URL = "https://github.com/acme/widgets/pull/99";
const ISSUE_BODY = [
  // The GH-tracker's intake path stamps this metadata block at the
  // top of the Issue body in plain-text `key: value` form. The
  // runtime's extractor parses it line-by-line.
  "ticket_path: .scratch/l3sf-github-tracker/issues/02-gh-tracker-t08-merge.md",
  "spec_version: 1.0.0",
  "acceptance_criteria_version: 1.1.0",
  "",
  "The rest of the Issue body describes the spec.",
].join("\n");
const ISSUE_TITLE = "T08 GH-track: dispatch entry";

const ISSUE_NUMBER_RT = 42;

function baseRuntimeOptions(opts?: Partial<ProductionAnswerGateOptions>): ProductionAnswerGateOptions {
  const { cwd } = makeFixtureTicketDir();
  return {
    issueNumber: ISSUE_NUMBER_RT,
    repo: REPO,
    cwd,
    feature: "l3sf-github-tracker",
    decision: "approve_refinement",
    shellOut: async () => ({ stdout: "" }),
    ...opts,
  };
}

test("intake-runtime-github: runProductionAnswerGate looks up the ticket via gh issue view and applies the typed transition", async () => {
  const { fn, recorded } = makeShellOut(
    buildRuntimeStdoutFor({
      issueNumber: ISSUE_NUMBER_RT,
      repo: REPO,
      prUrl: PR_URL,
      headSha: HEAD_SHA,
      issueBody: ISSUE_BODY,
      issueTitle: ISSUE_TITLE,
    }),
  );

  const result = await runProductionAnswerGate(
    baseRuntimeOptions({ shellOut: fn }),
  );

  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.equal(result.transitionId, "T08");
  assert.equal(result.fromState, "spec-awaiting-human");
  assert.equal(result.toState, "ready-to-implement");

  // The runtime consumed the GH reads in the documented order: Issue
  // view first, PR view second.
  const ghCalls = recorded.filter((cmd) => /^gh /.test(cmd));
  assert.ok(
    ghCalls.some((c) => /^gh issue view /.test(c)),
    `must include gh issue view: ${ghCalls.join(", ")}`,
  );
  assert.ok(
    ghCalls.some((c) => /^gh pr view /.test(c)),
    `must include gh pr view: ${ghCalls.join(", ")}`,
  );
});

test("intake-runtime-github: audit-anchor comment is posted after the transition with T-number, decision, commit_sha, versions, PR URL", async () => {
  const { fn, recorded } = makeShellOut(
    buildRuntimeStdoutFor({
      issueNumber: ISSUE_NUMBER_RT,
      repo: REPO,
      prUrl: PR_URL,
      headSha: HEAD_SHA,
      issueBody: ISSUE_BODY,
      issueTitle: ISSUE_TITLE,
    }),
  );

  const result = await runProductionAnswerGate(
    baseRuntimeOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  const body = commentCmds[0] ?? "";

  assert.match(body, /\bT08\b/, `must contain T08: ${body}`);
  assert.match(body, /\bapprove_refinement\b/, `must contain decision: ${body}`);
  assert.match(body, new RegExp(`\\b${HEAD_SHA}\\b`), `must contain commit_sha: ${body}`);
  assert.match(body, /\b1\.0\.0\b/, `must contain spec_version: ${body}`);
  assert.match(body, /\b1\.1\.0\b/, `must contain acceptance_criteria_version: ${body}`);
  assert.match(
    body,
    new RegExp(PR_URL.replace(/\//g, "\\/")),
    `must contain PR URL: ${body}`,
  );
});

test("intake-runtime-github: comment-post failure is SOFT — transition still applies, warning surfaced", async () => {
  const stdoutFor = buildRuntimeStdoutFor({
    issueNumber: ISSUE_NUMBER_RT,
    repo: REPO,
    prUrl: PR_URL,
    headSha: HEAD_SHA,
    issueBody: ISSUE_BODY,
    issueTitle: ISSUE_TITLE,
  });
  const shellOut = async (cmd: string) => {
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    return { stdout: stdoutFor(cmd) };
  };

  const result = await runProductionAnswerGate(baseRuntimeOptions({ shellOut }));
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.ok(
    result.warnings.some((w) => /issue comment post failed/i.test(w)),
    `warnings must include issue comment post failure; got ${result.warnings.join(", ")}`,
  );
});

test("intake-runtime-github: ticket not found exits with refused (ticket_path missing in Issue body)", async () => {
  const stdoutFor = buildRuntimeStdoutFor({
    issueNumber: ISSUE_NUMBER_RT,
    repo: REPO,
    prUrl: PR_URL,
    headSha: HEAD_SHA,
    issueBody: "no ticket path here",
    issueTitle: ISSUE_TITLE,
  });
  const shellOut = async (cmd: string) => ({ stdout: stdoutFor(cmd) });

  const result = await runProductionAnswerGate(baseRuntimeOptions({ shellOut }));
  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /ticket path|ticket_path/i);
});

test("intake-runtime-github: gh issue view parse failure is refused", async () => {
  const shellOut = async (cmd: string): Promise<{ stdout: string }> => {
    if (/^gh issue view --json /.test(cmd)) {
      return { stdout: "Usage: gh issue view [...]" };
    }
    return { stdout: "" };
  };

  const result = await runProductionAnswerGate(baseRuntimeOptions({ shellOut }));
  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /JSON|unexpected shape|issue view/i);
});

test("intake-runtime-github: pre-supplied decision is forwarded to the menu helper (or skipped when menu=false)", async () => {
  // When a decision is supplied, the runtime should NOT prompt the menu
  // — it should forward directly to the locked transition. The audit
  // anchor comment still posts.
  const { fn, recorded } = makeShellOut(
    buildRuntimeStdoutFor({
      issueNumber: ISSUE_NUMBER_RT,
      repo: REPO,
      prUrl: PR_URL,
      headSha: HEAD_SHA,
      issueBody: ISSUE_BODY,
      issueTitle: ISSUE_TITLE,
    }),
  );

  const result = await runProductionAnswerGate(
    baseRuntimeOptions({ shellOut: fn, decision: "approve_refinement" }),
  );
  assert.equal(result.kind, "applied");
  // No menu prompts → no extra stdin reads.
  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
});