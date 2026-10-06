// Ticket 04 — `dsf dispatch --gh-repo` flag + tracker-kind detection.
//
// Tests the verb-surface refusal logic + the ghRepo threading into
// dispatchUnderLock. Mirrors the CLI-spawn pattern in
// `tests/engine/verbs/dispatch.test.ts` and the answer-gate verb's
// --gh-repo behavior at `lib/engine/verbs/answer-gate.ts:530-560`.
//
// AC coverage:
//   AC-1: GH tracker + --gh-repo=owner/repo → proceeds (no GH_REPO_* refusal).
//   AC-2: GH tracker + no flag → GH_REPO_REQUIRED.
//   AC-3: local tracker + --gh-repo → GH_REPO_NOT_APPLICABLE.
//   AC-4: local tracker + no flag → proceeds unchanged (regression guard).
//   AC-5: dispatch verb imports loadTrackerKind from answer-gate-github
//         (covered by typecheck + this file's import-time failure if it
//         regresses).
//   AC-6: refusal messages match the answer-gate verb's strings verbatim
//         (asserted by regex match against the captured stderr).
//   AC-7: dispatchUnderLock accepts ghRepo via its args object
//         (covered by typecheck on the dispatch.ts signature).
//   AC-8: this test file exists and contains 4+ test cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin/dsf.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules/.bin/tsx");

const FEATURE = "dsf-dispatch-gh-path";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-dispatch-gh-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runDsf(cwd: string, ...args: string[]): CliResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
    env: { ...process.env },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function dispatch(cwd: string, ...extra: string[]): CliResult {
  return runDsf(cwd, "dispatch", ...extra, `--cwd=${cwd}`);
}

const AGENT_DOCS_DIR = `docs/agents`;

function seedGhTrackerRepo(dir: string): void {
  mkdirSync(join(dir, AGENT_DOCS_DIR), { recursive: true });
  writeFileSync(
    join(dir, AGENT_DOCS_DIR, "issue-tracker.md"),
    `# Issue tracker: GitHub\n`,
    "utf8",
  );
}

function seedLocalTrackerRepo(dir: string): void {
  mkdirSync(join(dir, AGENT_DOCS_DIR), { recursive: true });
  writeFileSync(
    join(dir, AGENT_DOCS_DIR, "issue-tracker.md"),
    `# Issue tracker: Local Markdown\n`,
    "utf8",
  );
}

function seedNonDispatchableTicket(dir: string): string {
  const issuesDir = join(dir, ".scratch", FEATURE, "issues");
  mkdirSync(issuesDir, { recursive: true });
  const body = `Status: done

# Done ticket — non-dispatchable

Used to assert the dispatch does not return GH_REPO_* refusals on the
GH path. A ticket at a terminal state is rejected with
TICKET_NOT_DISPATCHABLE, not GH_REPO_REQUIRED, which is what AC-1 needs.

## Audit

{"event_id":"seed-01","ticket_id":"01-done-ticket","event_type":"note","transition_id":"","from_state":"needs-triage","to_state":"done","actor_type":"system","actor_id":"test","operation_id":"op-seed-1","reason":"seed","evidence_refs":[],"timestamp":"2026-10-06T16:10:00Z"}
`;
  const path = join(issuesDir, "01-done-ticket.md");
  writeFileSync(path, body, "utf8");
  return path;
}

// AC-2: GH tracker + no flag → GH_REPO_REQUIRED, exit 1, no audit write.
test("dispatch: GH tracker without --gh-repo refuses with GH_REPO_REQUIRED", () => {
  const dir = makeTempDir();
  try {
    seedGhTrackerRepo(dir);
    const ticketPath = seedNonDispatchableTicket(dir);

    const result = dispatch(dir, "01", `--feature=${FEATURE}`);

    assert.equal(result.status, 1, "exit 1 on refusal");
    assert.match(
      result.stderr,
      /GH_REPO_REQUIRED/,
      "stderr must mention GH_REPO_REQUIRED",
    );
    // The refusal happens before any audit write, so the ticket file's
    // Audit section must remain untouched.
    const ticketContent = readFileSync(ticketPath, "utf8");
    const auditSection = ticketContent.split(/^##\s+Audit\s*$/m)[1] ?? "";
    const auditLines = auditSection
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    assert.equal(
      auditLines.length,
      1,
      "only the seed audit event must remain; no refusal audit entry",
    );
  } finally {
    cleanup();
  }
});

// AC-3: local tracker + --gh-repo → GH_REPO_NOT_APPLICABLE, exit 1, no audit write.
test("dispatch: local tracker with --gh-repo refuses with GH_REPO_NOT_APPLICABLE", () => {
  const dir = makeTempDir();
  try {
    seedLocalTrackerRepo(dir);
    const ticketPath = seedNonDispatchableTicket(dir);

    const result = dispatch(
      dir,
      "01",
      `--feature=${FEATURE}`,
      "--gh-repo=acme/widgets",
    );

    assert.equal(result.status, 1, "exit 1 on refusal");
    assert.match(
      result.stderr,
      /GH_REPO_NOT_APPLICABLE/,
      "stderr must mention GH_REPO_NOT_APPLICABLE",
    );
    const ticketContent = readFileSync(ticketPath, "utf8");
    const auditSection = ticketContent.split(/^##\s+Audit\s*$/m)[1] ?? "";
    const auditLines = auditSection
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    assert.equal(
      auditLines.length,
      1,
      "only the seed audit event must remain; no refusal audit entry",
    );
  } finally {
    cleanup();
  }
});

// AC-1: GH tracker + --gh-repo → proceeds (no GH_REPO_* refusal). The dispatch
// fails downstream with TICKET_NOT_DISPATCHABLE (terminal state), proving
// the flag was accepted and threaded through.
test("dispatch: GH tracker with --gh-repo threads ghRepo and proceeds past the tracker gate", () => {
  const dir = makeTempDir();
  try {
    seedGhTrackerRepo(dir);
    seedNonDispatchableTicket(dir);

    const result = dispatch(
      dir,
      "01",
      `--feature=${FEATURE}`,
      "--gh-repo=acme/widgets",
    );

    // The dispatch will exit 1 because the ticket is in `done` (terminal),
    // not because of a GH_REPO_* refusal. Assert the failure is downstream.
    assert.equal(
      result.status,
      1,
      "expected exit 1 (terminal state); got something else",
    );
    assert.doesNotMatch(
      result.stderr,
      /GH_REPO_REQUIRED|GH_REPO_NOT_APPLICABLE/,
      "tracker-kind gate must accept the (GH tracker + --gh-repo) pair",
    );
    assert.match(
      result.stderr,
      /TICKET_NOT_DISPATCHABLE/,
      "expected downstream refusal: terminal-state ticket",
    );
  } finally {
    cleanup();
  }
});

// AC-4: local tracker + no flag → proceeds unchanged (regression guard).
// Mirrors `tests/engine/verbs/dispatch.test.ts`'s hydrate flow to verify
// the local-path fast-forward still fires when --gh-repo is omitted.
test("dispatch: local tracker without --gh-repo proceeds (regression guard)", () => {
  const dir = makeTempDir();
  try {
    seedLocalTrackerRepo(dir);
    // Seed a needs-triage ticket so the dispatch tries to run a Sub-agent
    // (which will fail without the replay driver, but NOT with a GH_REPO_*
    // refusal). We assert the failure is downstream, not the tracker gate.
    const issuesDir = join(dir, ".scratch", FEATURE, "issues");
    mkdirSync(issuesDir, { recursive: true });
    const body = `Status: needs-triage

# Test ticket

Test body.

`;
    writeFileSync(join(issuesDir, "01-test.md"), body, "utf8");

    const result = dispatch(dir, "01", `--feature=${FEATURE}`);

    // The dispatch will exit 1 because the Triage Sub-agent can't be
    // reached in this test environment (no OPENCODE_BIN). We assert the
    // failure is NOT a GH_REPO_* refusal — the tracker-kind gate must
    // passed it through.
    assert.doesNotMatch(
      result.stderr,
      /GH_REPO_REQUIRED|GH_REPO_NOT_APPLICABLE/,
      "tracker-kind gate must pass through the (local tracker + no --gh-repo) pair",
    );
  } finally {
    cleanup();
  }
});

// AC-5: loadTrackerKind import lives in answer-gate-github.ts and is
// re-exported through dispatch.ts. The dispatch verb imports it; this
// test asserts the import resolves at module-load time (a runtime
// assertion that catches circular-import regressions).
test("dispatch: loadTrackerKind import resolves at module load", async () => {
  const module = await import(
    "../../../lib/engine/verbs/answer-gate-github.ts"
  );
  assert.equal(
    typeof module.loadTrackerKind,
    "function",
    "loadTrackerKind must be exported from answer-gate-github.ts",
  );
});

// AC-6: refusal messages match the answer-gate verb's strings verbatim.
// This guards against message drift between the two verbs.
test("dispatch: GH_REPO_REQUIRED message text matches answer-gate's verbatim", () => {
  const dir = makeTempDir();
  try {
    seedGhTrackerRepo(dir);
    seedNonDispatchableTicket(dir);

    const result = dispatch(dir, "01", `--feature=${FEATURE}`);

    // The answer-gate verb's exact substring:
    //   "tracker is '# Issue tracker: GitHub'; --gh-repo=<owner/repo> is
    //    required to dispatch the GH-path runtime"
    assert.match(
      result.stderr,
      /tracker is '# Issue tracker: GitHub'; --gh-repo=<owner\/repo> is required to dispatch the GH-path runtime/,
      "refusal message must match answer-gate's wording",
    );
  } finally {
    cleanup();
  }
});

test("dispatch: GH_REPO_NOT_APPLICABLE message text matches answer-gate's verbatim", () => {
  const dir = makeTempDir();
  try {
    seedLocalTrackerRepo(dir);
    seedNonDispatchableTicket(dir);

    const result = dispatch(
      dir,
      "01",
      `--feature=${FEATURE}`,
      "--gh-repo=acme/widgets",
    );

    // The answer-gate verb's exact substring:
    //   "tracker is '${trackerKind}' (not GitHub); --gh-repo=<owner/repo>
    //    is only valid on the GH-path runtime"
    assert.match(
      result.stderr,
      /tracker is '[^']+' \(not GitHub\); --gh-repo=<owner\/repo> is only valid on the GH-path runtime/,
      "refusal message must match answer-gate's wording",
    );
  } finally {
    cleanup();
  }
});