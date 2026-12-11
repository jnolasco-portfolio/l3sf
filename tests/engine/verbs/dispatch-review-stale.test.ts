// Ticket 07 (rerun bug 07) — the review dispatch refuses to spawn when the
// ticket's last T11 `[commit: <sha>]` binding is stale relative to the
// dispatch repo's current HEAD: the review would build its verdict on a dead
// diff, and the ticket round-trips through a pointless changes_requested
// cycle. Refusal names both SHAs so the operator re-runs implement.
//
// Observed in the sweep: the review evaluated a docs-only commit while the
// implementation already sat on the branch tip.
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
import { execSync } from "node:child_process";

import { dispatchUnderLock } from "../../../lib/engine/verbs/dispatch.ts";
import { WorktreeWorkspace } from "../../../lib/engine/seams/workspace/worktree.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";

const FEATURE = "l3sf-review-stale";
const AGENT_DOCS_DIR = "docs/agents";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-review-stale-"));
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

function seedRepo(dir: string): { ticketPath: string; head: string } {
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "test");
  mkdirSync(join(dir, AGENT_DOCS_DIR), { recursive: true });
  writeFileSync(
    join(dir, AGENT_DOCS_DIR, "issue-tracker.md"),
    `# Issue tracker: Local Markdown\n`,
    "utf8",
  );
  writeFileSync(join(dir, "README.md"), "seed\n", "utf8");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "seed");
  const head = git(dir, "rev-parse", "HEAD");

  // The ticket file stays uncommitted (audit trails trail the tree); the
  // T11 binding names the seed commit that carried the implementation.
  mkdirSync(join(dir, ".scratch", FEATURE, "issues"), { recursive: true });
  const t11 = {
    event_id: "evt-t11",
    ticket_id: `.scratch/${FEATURE}/issues/01-fr-7.md`,
    event_type: "transition",
    transition_id: "T11",
    from_state: "ready-to-implement",
    to_state: "ready-for-ci",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "op-t11",
    reason: `implemented FR-7 [commit: ${head.slice(0, 7)}; spec 1.0.0; acceptance criteria 1.0.0]`,
    evidence_refs: [],
    timestamp: "2026-10-17T00:00:00Z",
  };
  const t13 = {
    ...t11,
    event_id: "evt-t13",
    transition_id: "T13",
    from_state: "ready-for-ci",
    to_state: "ready-for-review",
    operation_id: "op-t13",
    reason: "CI passed",
    timestamp: "2026-10-17T00:00:01Z",
  };
  const ticketPath = join(dir, ".scratch", FEATURE, "issues", "01-fr-7.md");
  writeFileSync(
    ticketPath,
    "Status: ready-for-review\n\n# 01: FR-7\n\nTest body.\n\n## Audit\n" +
      JSON.stringify(t11) +
      "\n" +
      JSON.stringify(t13) +
      "\n",
    "utf8",
  );
  return { ticketPath, head };
}

function makeReviewEnvelope(reviewedSha: string): Envelope {
  return {
    operation_id: "op-review-stale",
    ticket_id: `.scratch/${FEATURE}/issues/01-fr-7.md`,
    agent: "l3sf-review",
    status: "succeeded",
    proposed_state: "ready-for-verify",
    current_state_observed: "ready-for-review",
    reason: "canned review envelope",
    output_artifacts: [
      {
        artifact_id: "review-1",
        type: "review",
        uri: "file:///review-1",
        // Canonical row shape: sidecar claim by `uri` + `content_sha256`
        // (the runAgentOverride path bypasses parse-phase validation, so
        // the placeholder sha exists for the TS union, not the runtime).
        content_sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        created_at: "2026-10-17T00:00:02Z",
      },
    ],
    evidence_refs: [{ artifact_id: "review-1" }],
    warnings: [],
    errors: [],
    created_at: "2026-10-17T00:00:02Z",
    kind: "review",
    review_analysis: {
      result: "approved",
      reviewed_commit_sha: reviewedSha,
      findings: [],
      reason: "canned approval",
    },
  } as Envelope;
}

function genEvents(): () => string {
  let counter = 0;
  return () => `evt-test-${(counter += 1).toString().padStart(4, "0")}`;
}

test("ticket 07: a stale T11 binding (binding != HEAD) refuses the review before the agent runs", async () => {
  const dir = makeTempDir();
  try {
    const { ticketPath, head: binding } = seedRepo(dir);

    // HEAD moves past the binding: a docs-only commit landed after the
    // implementation (the sweep's exact failure state).
    writeFileSync(join(dir, "NOTES.md"), "docs drift\n", "utf8");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "docs: add notes");
    const head = git(dir, "rev-parse", "HEAD");

    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope(binding) as never;
      },
    });

    assert.equal(agentCalled, 0, "the review sub-agent must not run against a dead diff");
    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, new RegExp(binding.slice(0, 7)), "refusal names the stale binding");
    assert.match(outcome.message, new RegExp(head.slice(0, 7)), "refusal names the current HEAD");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /stale/);
    assert.match(onDisk, /Status: ready-for-review/);
  } finally {
    cleanup();
  }
});

test("ticket 07: a binding equal to HEAD proceeds to the review and applies T18", async () => {
  const dir = makeTempDir();
  try {
    const { ticketPath, head } = seedRepo(dir);

    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope(head) as never;
      },
    });

    assert.equal(agentCalled, 1);
    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T18");
  } finally {
    cleanup();
  }
});

test("ticket 07: a ticket with no T11 binding is not blocked by the guard", async () => {
  const dir = makeTempDir();
  try {
    const { ticketPath } = seedRepo(dir);

    // Strip both audit events: the parsed ticket then has no binding.
    writeFileSync(
      ticketPath,
      "Status: ready-for-review\n\n# 01: FR-7\n\nTest body.\n\n## Audit\n",
      "utf8",
    );

    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope("abc1234") as never;
      },
    });

    assert.equal(agentCalled, 1);
    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T18");
  } finally {
    cleanup();
  }
});

// ---- Ticket 11 (rerun): guard skips must be visible in the ticket audit ----
// Ticket 12 (rerun) revises the replay expectation: the staleness guard is
// an environment fact (audit binding vs HEAD) that needs no agent turn, so
// it is **live** under replay cassettes — a stale binding refuses there
// too, and no guard-skip note is written for the staleness guard.

test("ticket 12: a stale T11 binding refuses the review under replay mode too", async () => {
  const dir = makeTempDir();
  try {
    const { ticketPath, head: binding } = seedRepo(dir);

    writeFileSync(join(dir, "NOTES.md"), "docs drift\n", "utf8");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "docs: add notes");
    const head = git(dir, "rev-parse", "HEAD");
    process.env["REPLAY_SCRIPT"] = "/tmp/nonexistent-replay-script.json";

    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope(binding) as never;
      },
    });

    assert.equal(agentCalled, 0, "the guard runs before the replay cassette");
    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, new RegExp(binding.slice(0, 7)));
    assert.match(outcome.message, new RegExp(head.slice(0, 7)));
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-binding-staleness-guard skipped/);
  } finally {
    delete process.env["REPLAY_SCRIPT"];
    cleanup();
  }
});

test("ticket 12: a fresh binding under replay mode applies T18 and writes no guard-skip note", async () => {
  const dir = makeTempDir();
  try {
    const { ticketPath, head } = seedRepo(dir);
    process.env["REPLAY_SCRIPT"] = "/tmp/nonexistent-replay-script.json";

    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope(head) as never;
      },
    });

    assert.equal(agentCalled, 1);
    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T18");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-binding-staleness-guard skipped/);
  } finally {
    delete process.env["REPLAY_SCRIPT"];
    cleanup();
  }
});

test("ticket 13: worktree routing with a binding equal to the worktree HEAD applies T18", async () => {
  const dir = makeTempDir();
  const l3sfHome = mkdtempSync(join(tmpdir(), "l3sf-stale-home-"));
  try {
    const { ticketPath, head: binding } = seedRepo(dir);
    writeFileSync(
      join(dir, "l3sf.config.json"),
      JSON.stringify({ workspace: { kind: "worktree" } }),
      "utf8",
    );
    // No prior worktree: the verb opens one, splitting from main at the
    // binding commit — its HEAD equals the binding, so the review proceeds.
    const worktreePath = join(l3sfHome, ".worktrees", FEATURE, "01");
    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      l3sfHomeOverride: l3sfHome,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope(binding) as never;
      },
    });

    assert.equal(agentCalled, 1);
    assert.equal(outcome.kind, "applied");
    if (outcome.kind !== "applied") return;
    assert.equal(outcome.transitionId, "T18");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-binding-staleness-guard skipped/);
    assert.ok(existsSync(worktreePath), "the verb opened the per-ticket worktree");
  } finally {
    rmSync(l3sfHome, { recursive: true, force: true });
    cleanup();
  }
});

test("ticket 13: worktree routing with a stale binding refuses the review (no skip note)", async () => {
  const dir = makeTempDir();
  const l3sfHome = mkdtempSync(join(tmpdir(), "l3sf-stale-home-"));
  try {
    // The worktree already exists when the dispatch runs (resume case) and
    // sits at the binding commit; main then moves with a docs-only commit,
    // and the fixture pins the NEW main tip as the ticket's T11 binding.
    // The stale main tip must not have failed the guard under worktree
    // routing — bug 07's refusal logic has to see the worker tree's HEAD.
    const { ticketPath, head: seedHead } = seedRepo(dir);
    writeFileSync(
      join(dir, "l3sf.config.json"),
      JSON.stringify({ workspace: { kind: "worktree" } }),
      "utf8",
    );
    const worktree = await WorktreeWorkspace.create({
      repoDir: dir,
      l3sfHome,
      feature: FEATURE,
      nn: "01",
    });
    writeFileSync(join(dir, "docs.md"), "docs update\n", "utf8");
    execSync("git add -A && git commit -qm docs", { cwd: dir });
    const staleBinding = execSync("git rev-parse HEAD", { cwd: dir, encoding: "utf8" }).trim();
    const audit = readFileSync(ticketPath, "utf8");
    // The T11 binding text is `[commit: <short>; spec …]`; swap the seed
    // SHA for the post-docs main tip to make the binding stale.
    const seedBindingText = `[commit: ${seedHead.slice(0, 7)}`;
    assert.ok(audit.includes(seedBindingText), "fixture T11 binding present");
    writeFileSync(
      ticketPath,
      audit.replace(
        seedBindingText,
        `[commit: ${staleBinding.slice(0, 7)}`,
      ),
      "utf8",
    );

    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      l3sfHomeOverride: l3sfHome,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope(staleBinding) as never;
      },
    });

    assert.equal(agentCalled, 0, "refusal happens before the agent runs");
    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /stale/i);
    const worktreeHead = execSync("git rev-parse HEAD", { cwd: worktree.path, encoding: "utf8" }).trim();
    assert.match(outcome.message, new RegExp(worktreeHead.slice(0, 7)));
    assert.match(outcome.message, new RegExp(staleBinding.slice(0, 7)));
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-binding-staleness-guard skipped/);
  } finally {
    rmSync(l3sfHome, { recursive: true, force: true });
    cleanup();
  }
});

test("ticket 11: a live local staleness refusal writes no guard-skip note", async () => {
  const dir = makeTempDir();
  try {
    const { ticketPath, head: binding } = seedRepo(dir);
    writeFileSync(join(dir, "NOTES.md"), "docs drift\n", "utf8");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "docs: add notes");

    let agentCalled = 0;
    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: async () => {
        agentCalled += 1;
        return makeReviewEnvelope(binding) as never;
      },
    });

    assert.equal(agentCalled, 0);
    assert.equal(outcome.kind, "refused");
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.doesNotMatch(onDisk, /t11-binding-staleness-guard skipped/);
  } finally {
    cleanup();
  }
});
