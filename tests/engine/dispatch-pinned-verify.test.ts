// The verify dispatch executes against a checkout of the pinned commit
// (ticket `implementation-ground-truth/04`).
//
// The exact-commit pin was a string comparison on a self-report. The
// verify role had no git tool, so it could not check out the commit it
// claimed to verify, and the CI runner executed against the working tree.
// A working tree carries files the commit does not, so the verification's
// headline evidence could describe a tree the commit could not reproduce.
//
// What the pin *reads* is the pinned workspace's behaviour, and that is
// pinned where it lives (`tests/engine/seams/workspace/pinned.test.ts`:
// the checkout carries exactly the commit's tree, an untracked file is
// invisible, the state directory is overlaid, a bad commit refuses). These
// tests cover the dispatch's half of the contract: it consults
// `pinnedCommitSha`, and it does not leave the checkout behind. Before
// ticket /32 they observed the role's reads through a stub model inside the
// native loop; the carrier does not host a model, so the reads are no longer
// observable from here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runAgent } from "../../lib/engine/dispatch.ts";
import { PinnedCheckoutError } from "../../lib/engine/seams/workspace/pinned.ts";

const VERIFY_ENVELOPE = {
  operation_id: "op-pinned-verify",
  ticket_id: ".scratch/feature/issues/01-x.md",
  agent: "l3sf-verify",
  status: "succeeded",
  proposed_state: "awaiting-human-decision",
  current_state_observed: "ready-for-verify",
  reason: "verified against the pinned commit",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-10-20T00:00:00Z",
  kind: "verify",
  verification_analysis: {
    commit_sha: "abc1234",
    acceptance_criteria_results: [
      { criterion_id: "AC-001", status: "passed", evidence_refs: [], notes: "ok" },
    ],
    commands_run: ["npm test"],
    environment: {
      operating_system: "linux",
      runtime_versions: { node: "22.0.0" },
      dependency_lock_hash: null,
    },
    result: "passed",
  },
};

function makeTempRepo(): { repo: string; sha: string; l3sfHome: string } {
  const repo = mkdtempSync(join(tmpdir(), "l3sf-pinned-verify-"));
  const l3sfHome = mkdtempSync(join(tmpdir(), "l3sf-pinned-verify-home-"));
  execSync("git init -q", { cwd: repo });
  execSync('git config user.name "L3SF Test"', { cwd: repo });
  execSync('git config user.email "l3sf-test@example.com"', { cwd: repo });
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "a.ts"), "export const a = 1;\n", "utf8");
  execSync("git add -A && git commit -qm first", { cwd: repo });
  execSync("git branch -M main", { cwd: repo });
  const sha = execSync("git rev-parse HEAD", { cwd: repo }).toString().trim();
  return { repo, sha, l3sfHome };
}

test("verify dispatch: the dispatch consults pinnedCommitSha and refuses an unresolvable commit", async () => {
  const { repo, l3sfHome } = makeTempRepo();
  try {
    // A pin that cannot be checked out must refuse, not quietly verify the
    // working tree — that fallback is the defect the pin exists to stop.
    await assert.rejects(
      async () =>
        runAgent({
          role: "verify",
          prompt: "verify the ticket against the pinned commit",
          cwd: repo,
          l3sfHomeOverride: l3sfHome,
          pinnedCommitSha: "0".repeat(40),
        }),
      (err: unknown) => err instanceof PinnedCheckoutError,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("verify dispatch: the pinned checkout is removed when the dispatch ends", async () => {
  const { repo, sha, l3sfHome } = makeTempRepo();
  const previous = process.env.L3SF_REPLAY_ENVELOPE;
  try {
    // The replay cassette short-circuits the carrier, so the assertion is
    // about the dispatch surface: the checkout the role would run in is
    // created, and it is gone when the dispatch returns.
    process.env.L3SF_REPLAY_ENVELOPE = JSON.stringify(VERIFY_ENVELOPE);
    writeFileSync(join(repo, "uncommitted.test.ts"), "test\n", "utf8");

    const envelope = await runAgent({
      role: "verify",
      prompt: "verify the ticket against the pinned commit",
      cwd: repo,
      l3sfHomeOverride: l3sfHome,
      pinnedCommitSha: sha,
    });
    assert.equal(envelope.kind, "verify");

    const worktrees = execSync("git worktree list", { cwd: repo }).toString();
    assert.ok(
      !worktrees.includes(join(l3sfHome, ".worktrees")),
      `the pinned checkout must be deregistered; worktrees:\n${worktrees}`,
    );
    assert.equal(
      existsSync(join(l3sfHome, ".worktrees"))
        ? readdirSync(join(l3sfHome, ".worktrees")).length
        : 0,
      0,
      "no pinned checkout directory may survive the dispatch",
    );
    assert.ok(
      existsSync(join(repo, "uncommitted.test.ts")),
      "the working tree must be left alone",
    );
  } finally {
    if (previous === undefined) delete process.env.L3SF_REPLAY_ENVELOPE;
    else process.env.L3SF_REPLAY_ENVELOPE = previous;
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});
