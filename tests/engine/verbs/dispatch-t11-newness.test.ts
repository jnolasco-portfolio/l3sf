// Ticket 06 (rerun bug 06) — a T11 proposal is refused unless its
// `implement_analysis.commit_sha` names a commit that is NEW relative to the
// dispatch's spawn-time HEAD (exists in the repo and is a descendant of
// spawn-time HEAD, i.e. the agent produced a commit in this dispatch).
//
// Observed in the sweep: the first implement dispatch ended without calling
// `create_commit`, pinned the pre-existing spec commit as `commit_sha`, and
// the engine recorded T11 — corrupting the audit's [commit: <sha>] binding
// the review later trusted.
//
// Scope-change proposals (T12, commit_sha null) are unaffected.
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

const FEATURE = "l3sf-t11-newness";
const AGENT_DOCS_DIR = "docs/agents";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-t11-newness-"));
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

function makeImplementEnvelope(commitSha: string | null, scopeChange = false): Envelope {
  const artifactId = scopeChange
    ? "known-limitation"
    : `commit-${commitSha}`;
  return {
    operation_id: "op-t11-newness",
    ticket_id: `.scratch/${FEATURE}/issues/01-fr-7.md`,
    agent: "l3sf-implement",
    status: scopeChange ? "human_decision_required" : "succeeded",
    proposed_state: scopeChange ? "awaiting-human-decision" : "ready-for-ci",
    current_state_observed: "ready-to-implement",
    reason: scopeChange
      ? "canned scope-change probe"
      : "canned T11 probe",
    output_artifacts: [
      {
        artifact_id: artifactId,
        type: scopeChange ? "note" : "commit",
        ...(scopeChange ? {} : { uri: "refs/heads/main", sha: commitSha }),
        created_at: "2026-10-17T00:00:00Z",
      },
    ],
    evidence_refs: [{ artifact_id: artifactId }],
    warnings: [],
    errors: [],
    created_at: "2026-10-17T00:00:00Z",
    kind: "implement",
    implement_analysis: {
      commit_sha: commitSha,
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.0.0",
      files_changed: ["README.md"],
      tests_added: [],
      known_limitations: [],
      scope_change: scopeChange,
      scope_change_reason: scopeChange ? "canned scope-change reason" : null,
      incomplete_reason: null,
    },
  } as Envelope;
}

function genEvents(): () => string {
  let counter = 0;
  return () => `evt-test-${(counter += 1).toString().padStart(4, "0")}`;
}

test("ticket 06: a T11 whose commit_sha is the spawn-time HEAD is refused; no transition recorded", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    const spawnHead = git(dir, "rev-parse", "HEAD");

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => makeImplementEnvelope(spawnHead) as never,
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /spawn-time HEAD/i);
    assert.match(outcome.message, new RegExp(spawnHead.slice(0, 7)), "refusal must name the supplied SHA");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /Status: ready-to-implement/);
    assert.doesNotMatch(onDisk, /"transition_id":"T11"/);
  } finally {
    cleanup();
  }
});

test("ticket 06: a T11 whose commit_sha does not exist in the repo is refused", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    const blobSha = git(dir, "hash-object", "README.md");

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => makeImplementEnvelope(blobSha) as never,
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /does not resolve to a commit|unknown commit/i);
  } finally {
    cleanup();
  }
});

test("ticket 06: a T11 with a genuinely new commit (spawn HEAD ancestor) applies", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    let newSha = "";

    // The "agent" produces the real commit DURING the dispatch (between
    // the verb's spawn-time HEAD capture and the T11 check).
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        writeFileSync(join(dir, "README.md"), "seed\nplus implementation\n", "utf8");
        git(dir, "add", "-A");
        git(dir, "commit", "-q", "-m", "feat: implement FR-7");
        newSha = git(dir, "rev-parse", "HEAD");
        return makeImplementEnvelope(newSha) as never;
      },
    });

    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T11");
  } finally {
    cleanup();
  }
});

test("ticket 06: a T12 scope-change proposal (commit_sha null) is unaffected", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => makeImplementEnvelope(null, true) as never,
    });

    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T12");
  } finally {
    cleanup();
  }
});

// ---- Ticket 11 (rerun): guard skips must be visible in the ticket audit ----

test("ticket 11: replay cassette skip applies the canned T11 and writes one guard-skip note", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    const spawnHead = git(dir, "rev-parse", "HEAD");
    process.env["REPLAY_SCRIPT"] = "/tmp/nonexistent-replay-script.json";

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      // Pinning the spawn-time HEAD would be refused live; under replay
      // the guard is skipped and the canned SHA is legitimate.
      runAgentOverride: async () => makeImplementEnvelope(spawnHead) as never,
    });

    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T11");

    const onDisk = readFileSync(ticketPath, "utf8");
    const matches = onDisk.match(/t11-commit-newness-guard skipped/g) ?? [];
    assert.equal(matches.length, 1, "exactly one skip note");
    assert.match(onDisk, /skipped: replay cassette active/);
    assert.doesNotMatch(onDisk, /worktree routing/);
    // The note must not change state or record a transition.
    assert.match(onDisk, /"event_type":"note"/);
    assert.match(onDisk, /"transition_id":""/);
  } finally {
    delete process.env["REPLAY_SCRIPT"];
    cleanup();
  }
});

test("ticket 13: worktree routing applies a genuine in-worktree commit (guard live, no skip note)", async () => {
  const dir = makeTempDir();
  const l3sfHome = mkdtempSync(join(tmpdir(), "l3sf-t11-home-"));
  try {
    const ticketPath = seedRepo(dir);
    writeFileSync(
      join(dir, "l3sf.config.json"),
      JSON.stringify({ workspace: { kind: "worktree" } }),
      "utf8",
    );

    // The worker commits inside the per-ticket worktree (the subgraph's
    // tool surface would do this) — the verb opens the same tree
    // idempotently to capture the spawn-time HEAD.
    const worktreePath = join(l3sfHome, ".worktrees", FEATURE, "01");
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      l3sfHomeOverride: l3sfHome,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        writeFileSync(join(worktreePath, "CHANGE.md"), "implemented FR-7\n", "utf8");
        git(worktreePath, "add", "-A");
        git(worktreePath, "commit", "-q", "-m", "feat: implement FR-7");
        const newSha = git(worktreePath, "rev-parse", "HEAD");
        return makeImplementEnvelope(newSha) as never;
      },
    });

    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T11");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-commit-newness-guard skipped/, "the guard ran — no skip note");
  } finally {
    rmSync(l3sfHome, { recursive: true, force: true });
    cleanup();
  }
});

test("ticket 13: worktree routing refuses a T11 pinning the worktree spawn-time HEAD", async () => {
  const dir = makeTempDir();
  const l3sfHome = mkdtempSync(join(tmpdir(), "l3sf-t11-home-"));
  try {
    const ticketPath = seedRepo(dir);
    writeFileSync(
      join(dir, "l3sf.config.json"),
      JSON.stringify({ workspace: { kind: "worktree" } }),
      "utf8",
    );

    // The fresh worktree splits from the dispatch repo's current branch,
    // so its spawn-time HEAD is the seed commit. The canned fake agent
    // never commits and pins that HEAD — refused, naming both SHAs.
    const worktreePath = join(l3sfHome, ".worktrees", FEATURE, "01");
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      l3sfHomeOverride: l3sfHome,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        const spawnHead = git(worktreePath, "rev-parse", "HEAD");
        return makeImplementEnvelope(spawnHead) as never;
      },
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /spawn-time HEAD/i);
    const spawnHead = git(worktreePath, "rev-parse", "HEAD");
    assert.match(outcome.message, new RegExp(spawnHead.slice(0, 7)));
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-commit-newness-guard skipped/);
  } finally {
    rmSync(l3sfHome, { recursive: true, force: true });
    cleanup();
  }
});

test("ticket 11: a live local refusal writes no guard-skip note", async () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedRepo(dir);
    const spawnHead = git(dir, "rev-parse", "HEAD");

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => makeImplementEnvelope(spawnHead) as never,
    });

    assert.equal(outcome.kind, "refused");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-commit-newness-guard skipped/);
  } finally {
    cleanup();
  }
});
