// Ticket `t11-commit-completeness/01` — a T11 proposal is refused when the
// worker tree still carries implementation the commit does not contain.
//
// Observed in the sweep: the ticket-04 implement dispatch committed only
// `src/server.ts` and left the ticket's own `tests/server.test.ts` untracked.
// The verify step then reported "17/17 green against commit 4c51018" — 7 of
// the 17 cases came from a file the pinned commit did not contain, so the
// exact-commit pin described a tree the commit could not reproduce.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

import { dispatchUnderLock } from "../../../lib/engine/verbs/dispatch.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";

const FEATURE = "l3sf-t11-completeness";
const AGENT_DOCS_DIR = "docs/agents";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-t11-completeness-"));
  tempDirs.push(dir);
  return dir;
}
function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function git(dir: string, ...args: string[]): string {
  return execSync(`git ${args.map((a) => `'${a}'`).join(" ")}`, {
    cwd: dir,
    encoding: "utf8",
  }).trim();
}

function seedRepo(dir: string): string {
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "test");
  mkdirSync(join(dir, AGENT_DOCS_DIR), { recursive: true });
  writeFileSync(
    join(dir, AGENT_DOCS_DIR, "issue-tracker.md"),
    `# Issue tracker: Local Markdown\n`,
    "utf8",
  );
  mkdirSync(join(dir, ".scratch", FEATURE, "issues"), { recursive: true });
  const ticketPath = join(dir, ".scratch", FEATURE, "issues", "01-fr-7.md");
  writeFileSync(ticketPath, "Status: ready-to-implement\n\n# 01: FR-7\n\nTest body.\n\n## Audit\n", "utf8");
  writeFileSync(join(dir, "README.md"), "seed\n", "utf8");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "seed");
  return ticketPath;
}

function makeImplementEnvelope(commitSha: string): Envelope {
  return {
    operation_id: "op-t11-completeness",
    ticket_id: `.scratch/${FEATURE}/issues/01-fr-7.md`,
    agent: "l3sf-implement",
    status: "succeeded",
    proposed_state: "ready-for-ci",
    current_state_observed: "ready-to-implement",
    reason: "canned T11 probe",
    output_artifacts: [
      {
        artifact_id: `commit-${commitSha}`,
        type: "commit",
        uri: "refs/heads/main",
        sha: commitSha,
        created_at: "2026-10-20T00:00:00Z",
      },
    ],
    evidence_refs: [{ artifact_id: `commit-${commitSha}` }],
    warnings: [],
    errors: [],
    created_at: "2026-10-20T00:00:00Z",
    kind: "implement",
    implement_analysis: {
      commit_sha: commitSha,
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.0.0",
      files_changed: ["src/server.ts"],
      tests_added: ["tests/server.test.ts"],
      known_limitations: [],
      scope_change: false,
      scope_change_reason: null,
      incomplete_reason: null,
    },
  } as Envelope;
}

function genEvents(): () => string {
  let counter = 0;
  return () => `evt-test-${(counter += 1).toString().padStart(4, "0")}`;
}

test("ticket 01: a T11 whose tree still carries an untracked test file is refused", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "tests"), { recursive: true });

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        // The agent commits the file it edited and leaves the ticket's own
        // test file behind — the sweep's ticket-04 shape.
        writeFileSync(join(dir, "src", "server.ts"), "export const server = 1;\n", "utf8");
        writeFileSync(join(dir, "tests", "server.test.ts"), "import { server } from '../src/server.ts';\n", "utf8");
        git(dir, "add", "-A", "--", "src/server.ts");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        return makeImplementEnvelope(git(dir, "rev-parse", "HEAD")) as never;
      },
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /tests\/server\.test\.ts/);
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /Status: ready-to-implement/);
    assert.doesNotMatch(onDisk, /"transition_id":"T11"/);
    assert.match(onDisk, /"operation_id":"t11-commit-completeness-guard"/);
  } finally {
    cleanup();
  }
});

test("ticket 01: a T11 whose tree carries only noise is applied", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    mkdirSync(join(dir, "src"), { recursive: true });

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        writeFileSync(join(dir, "src", "server.ts"), "export const server = 1;\n", "utf8");
        git(dir, "add", "-A", "--", "src/server.ts");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        // Noise the implement role stages around by design.
        writeFileSync(join(dir, ".todo.json"), '{"todos":[]}\n', "utf8");
        mkdirSync(join(dir, "node_modules", "express"), { recursive: true });
        writeFileSync(join(dir, "node_modules", "express", "index.js"), "// dep\n", "utf8");
        return makeImplementEnvelope(git(dir, "rev-parse", "HEAD")) as never;
      },
    });

    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T11");
  } finally {
    cleanup();
  }
});

test("ticket 01: a modified tracked file is refused even at the repository root", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    mkdirSync(join(dir, "src"), { recursive: true });

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        writeFileSync(join(dir, "src", "server.ts"), "export const server = 1;\n", "utf8");
        git(dir, "add", "-A", "--", "src/server.ts");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        writeFileSync(join(dir, "README.md"), "seed\nplus an uncommitted edit\n", "utf8");
        return makeImplementEnvelope(git(dir, "rev-parse", "HEAD")) as never;
      },
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /README\.md/);
  } finally {
    cleanup();
  }
});

test("ticket 01: a replay cassette skips the guard and records one skip note", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "tests"), { recursive: true });
    process.env["REPLAY_SCRIPT"] = "/tmp/nonexistent-replay-script.json";

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        writeFileSync(join(dir, "src", "server.ts"), "export const server = 1;\n", "utf8");
        writeFileSync(join(dir, "tests", "server.test.ts"), "import { server } from '../src/server.ts';\n", "utf8");
        git(dir, "add", "-A", "--", "src/server.ts");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        return makeImplementEnvelope(git(dir, "rev-parse", "HEAD")) as never;
      },
    });

    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T11");
    const onDisk = readFileSync(ticketPath, "utf8");
    const skips = onDisk.match(/t11-commit-completeness-guard skipped/g) ?? [];
    assert.equal(skips.length, 1, "exactly one skip note");
  } finally {
    delete process.env["REPLAY_SCRIPT"];
    cleanup();
  }
});

test("ticket 01: a T11 pinned to an older commit is refused — the tree carries what the pin does not", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "tests"), { recursive: true });

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        // The dispatch made two commits and pins the first: the pin does not
        // carry the test file the second commit added.
        writeFileSync(join(dir, "src", "server.ts"), "export const server = 1;\n", "utf8");
        git(dir, "add", "-A", "--", "src/server.ts");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        const pinned = git(dir, "rev-parse", "HEAD");
        writeFileSync(join(dir, "tests", "server.test.ts"), "import { server } from '../src/server.ts';\n", "utf8");
        git(dir, "add", "-A", "--", "tests/server.test.ts");
        git(dir, "commit", "-q", "-m", "test: cover FR-7");
        return makeImplementEnvelope(pinned) as never;
      },
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /tests\/server\.test\.ts/);
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /Status: ready-to-implement/);
    assert.doesNotMatch(onDisk, /"transition_id":"T11"/);
  } finally {
    cleanup();
  }
});

test("ticket 01: a tree the engine cannot evaluate records a not-evaluated note and applies the T11", async () => {
  const dir = makeTempDir();
  try {
    // A target that is not a git repository: `git status` cannot answer.
    mkdirSync(join(dir, ".scratch", FEATURE, "issues"), { recursive: true });
    const ticketPath = join(dir, ".scratch", FEATURE, "issues", "01-fr-7.md");
    writeFileSync(ticketPath, "Status: ready-to-implement\n\n# 01: FR-7\n\nTest body.\n\n## Audit\n", "utf8");

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => makeImplementEnvelope("0".repeat(40)) as never,
    });

    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T11");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /"operation_id":"t11-commit-completeness-guard"/);
    assert.match(onDisk, /not evaluated/);
  } finally {
    cleanup();
  }
});
