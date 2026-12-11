// Ticket `implementation-ground-truth/06` — a T11 proposal is refused when
// the commit it names carries no implementation.
//
// Observed in the measurement run against the todo-app's FR-3 ticket: the
// implement dispatch landed its implementation as `16c09a5`, the CI gate
// failed the ticket, and the engine's T14 audit row left the ticket body
// dirty. The implement re-dispatch took the binding-refresh path, committed
// the dirty ticket body — one file, three lines — and proposed that commit.
// The review dispatch caught it: "The recorded T11 implementation SHA
// 0d1ee27 is an audit-only commit".
//
// The existing completeness guard could not catch it: it compares the
// working tree against the proposed commit, and a commit that changes only
// the ticket body leaves the tree clean. The tree looks complete while the
// commit describes nothing.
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
import { implementationBearingPaths } from "../../../lib/engine/t11-commit-completeness.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";

const FEATURE = "l3sf-t11-carries-implementation";
const AGENT_DOCS_DIR = "docs/agents";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-t11-carries-"));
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
  writeFileSync(
    ticketPath,
    "Status: ready-to-implement\n\n# 01: FR-7\n\nTest body.\n\n## Audit\n",
    "utf8",
  );
  writeFileSync(join(dir, "README.md"), "seed\n", "utf8");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "seed");
  return ticketPath;
}

function makeImplementEnvelope(commitSha: string): Envelope {
  return {
    operation_id: "op-t11-carries-implementation",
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
      tests_added: [],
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

test("ticket 01: a T11 whose commit carries only the ticket body is refused", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        // The binding-refresh shape: the implementation is already in HEAD,
        // the engine's audit row left the ticket body dirty, and the role
        // committed that row and proposed the result.
        // The engine's audit row left the ticket body dirty. The role
        // committed that body and proposed the result.
        writeFileSync(
          ticketPath,
          "Status: ready-to-implement\n\n# 01: FR-7\n\nTest body.\n\nA note the engine wrote.\n\n## Audit\n",
          "utf8",
        );
        git(dir, "add", "-A", "--", ".scratch");
        git(dir, "commit", "-q", "-m", "chore: record the audit row");
        return makeImplementEnvelope(git(dir, "rev-parse", "HEAD")) as never;
      },
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /carries\s+only|no implementation/i);
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /Status: ready-to-implement/);
    assert.doesNotMatch(onDisk, /"transition_id":"T11"/);
    assert.match(
      onDisk,
      /"operation_id":"t11-commit-carries-implementation-guard"/,
    );
  } finally {
    cleanup();
  }
});

test("ticket 01: a binding refresh is accepted — the audit-only commit sits on top of the implementation", async () => {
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
        // The implementation lands in its own commit — the spawn-time HEAD
        // carries it.
        writeFileSync(join(dir, "src", "server.ts"), "export const server = 1;\n", "utf8");
        git(dir, "add", "-A", "--", "src");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        // The engine's audit row leaves the ticket body dirty; the role
        // commits that body on top and proposes the result.
        writeFileSync(
          ticketPath,
          "Status: ready-to-implement\n\n# 01: FR-7\n\nTest body.\n\nA note the engine wrote.\n\n## Audit\n",
          "utf8",
        );
        git(dir, "add", "-A", "--", ".scratch");
        git(dir, "commit", "-q", "-m", "chore: record the audit row");
        return makeImplementEnvelope(git(dir, "rev-parse", "HEAD")) as never;
      },
    });

    assert.equal(outcome.kind, "applied", JSON.stringify(outcome));
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T11");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /Status: ready-for-ci/);
    assert.match(onDisk, /"transition_id":"T11"/);
    assert.doesNotMatch(
      onDisk,
      /"operation_id":"t11-commit-carries-implementation-guard"/,
      "the binding refresh must not trip the carries-implementation guard",
    );
  } finally {
    cleanup();
  }
});

test("ticket 01: a T11 whose commit carries the implementation is accepted", async () => {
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
        git(dir, "add", "-A", "--", "src");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        return makeImplementEnvelope(git(dir, "rev-parse", "HEAD")) as never;
      },
    });

    assert.notEqual(outcome.kind, "refused", JSON.stringify(outcome));
  } finally {
    cleanup();
  }
});

test("the classifier: the ticket body and the state directory are not implementation", () => {
  assert.deepEqual(
    implementationBearingPaths([
      ".scratch/feature/issues/01-x.md",
      ".scratch/feature/spec.md",
    ]),
    [],
    "a change to the state directory carries no implementation",
  );
  assert.deepEqual(
    implementationBearingPaths([
      ".scratch/feature/issues/01-x.md",
      "src/server.ts",
    ]),
    ["src/server.ts"],
  );
  assert.deepEqual(
    implementationBearingPaths(["node_modules/express/index.js"]),
    [],
    "a dependency directory is not implementation",
  );
});
