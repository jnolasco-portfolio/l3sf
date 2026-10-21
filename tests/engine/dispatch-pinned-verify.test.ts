// The verify dispatch executes against a checkout of the pinned commit
// (ticket `implementation-ground-truth/04`).
//
// The exact-commit pin was a string comparison on a self-report. The
// verify role had no git tool, so it could not check out the commit it
// claimed to verify, and the CI runner executed against the working tree.
// A working tree carries files the commit does not, so the verification's
// headline evidence could describe a tree the commit could not reproduce.
//
// The test drives the verify dispatch against a repository whose working
// tree carries a file the pinned commit does not, and reads that file
// through the dispatch's own tool surface. The read must fail.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runAgent } from "../../lib/engine/dispatch.ts";

const VERIFY_ENVELOPE = {
  operation_id: "op-pinned-verify",
  ticket_id: ".scratch/feature/issues/01-x.md",
  agent: "dsf-verify",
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

function makeTempRepo(): { repo: string; sha: string; dsfHome: string } {
  const repo = mkdtempSync(join(tmpdir(), "dsf-pinned-verify-"));
  const dsfHome = mkdtempSync(join(tmpdir(), "dsf-pinned-verify-home-"));
  execSync("git init -q", { cwd: repo });
  execSync('git config user.name "DSF Test"', { cwd: repo });
  execSync('git config user.email "dsf-test@example.com"', { cwd: repo });
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "a.ts"), "export const a = 1;\n", "utf8");
  execSync("git add -A && git commit -qm first", { cwd: repo });
  execSync("git branch -M main", { cwd: repo });
  const sha = execSync("git rev-parse HEAD", { cwd: repo }).toString().trim();
  return { repo, sha, dsfHome };
}

/**
 * A model that reads one file through the dispatch's tool surface and then
 * emits the verify envelope. The tool result is captured so the test can
 * see what the read returned.
 */
function makeReadingModel(target: string): {
  model: unknown;
  toolResults: string[];
} {
  const toolResults: string[] = [];
  let calls = 0;
  const model = {
    specificationVersion: "v4",
    provider: "stub-pinned",
    modelId: "stub/pinned",
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate(options: { prompt?: unknown }) {
      calls += 1;
      if (calls === 1) {
        return {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: "call-1",
              toolName: "read_file",
              input: JSON.stringify({ path: target }),
            },
          ],
          finishReason: { unified: "tool-calls" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      // The second call carries the tool result in its prompt.
      const prompt = options.prompt as
        | Array<{ role?: string; content?: unknown }>
        | undefined;
      for (const message of prompt ?? []) {
        if (message.role !== "tool") continue;
        const content = message.content;
        if (typeof content === "string") toolResults.push(content);
        else if (Array.isArray(content)) {
          for (const part of content) {
            const record = part as {
              type?: string;
              text?: string;
              output?: { type?: string; value?: unknown };
            };
            if (typeof record.text === "string") toolResults.push(record.text);
            const value = record.output?.value;
            if (typeof value === "string") toolResults.push(value);
            else if (value !== undefined) toolResults.push(JSON.stringify(value));
          }
        }
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify(VERIFY_ENVELOPE) }],
        finishReason: { unified: "stop" as const },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
  };
  return { model, toolResults };
}

test("verify dispatch: a file the working tree carries and the commit does not is invisible", async () => {
  const { repo, sha, dsfHome } = makeTempRepo();
  try {
    // The exact shape of the 2026-10-20 defect: the implement dispatch wrote
    // the ticket's own test file and never committed it.
    writeFileSync(join(repo, "uncommitted.test.ts"), "test\n", "utf8");

    const { model, toolResults } = makeReadingModel("uncommitted.test.ts");
    await runAgent({
      role: "verify",
      prompt: "verify the ticket against the pinned commit",
      model: model as never,
      cwd: repo,
      dsfHomeOverride: dsfHome,
      pinnedCommitSha: sha,
    });

    assert.ok(toolResults.length > 0, "the tool result must reach the model");
    const observed = toolResults.join("\n");
    assert.ok(
      !observed.includes("test\n") || /error|not found|no such file|ENOENT/i.test(observed),
      `the read must fail in the pinned checkout; the model saw: ${observed.slice(0, 400)}`,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("verify dispatch: a file the commit carries is readable", async () => {
  const { repo, sha, dsfHome } = makeTempRepo();
  try {
    const { model, toolResults } = makeReadingModel("src/a.ts");
    await runAgent({
      role: "verify",
      prompt: "verify the ticket against the pinned commit",
      model: model as never,
      cwd: repo,
      dsfHomeOverride: dsfHome,
      pinnedCommitSha: sha,
    });
    const observed = toolResults.join("\n");
    assert.ok(
      observed.includes("export const a = 1;"),
      `the committed file must be readable in the pinned checkout; the model saw: ${observed.slice(0, 400)}`,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("verify dispatch: the pinned checkout is removed when the dispatch ends", async () => {
  const { repo, sha, dsfHome } = makeTempRepo();
  try {
    const { model } = makeReadingModel("src/a.ts");
    await runAgent({
      role: "verify",
      prompt: "verify the ticket against the pinned commit",
      model: model as never,
      cwd: repo,
      dsfHomeOverride: dsfHome,
      pinnedCommitSha: sha,
    });
    const worktrees = execSync("git worktree list", { cwd: repo }).toString();
    assert.ok(
      !worktrees.includes(join(dsfHome, ".worktrees", "pinned")),
      `the pinned checkout must be deregistered; worktrees:\n${worktrees}`,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("verify dispatch: without a pin the dispatch reads the working tree", async () => {
  const { repo, dsfHome } = makeTempRepo();
  try {
    writeFileSync(join(repo, "uncommitted.test.ts"), "test\n", "utf8");
    const { model, toolResults } = makeReadingModel("uncommitted.test.ts");
    await runAgent({
      role: "verify",
      prompt: "verify the ticket against the pinned commit",
      model: model as never,
      cwd: repo,
      dsfHomeOverride: dsfHome,
    });
    const observed = toolResults.join("\n");
    assert.ok(
      observed.includes("test"),
      `without a pin the working tree is the tree; the model saw: ${observed.slice(0, 400)}`,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("verify dispatch: the ticket's state directory is the current one", async () => {
  const { repo, sha, dsfHome } = makeTempRepo();
  try {
    mkdirSync(join(repo, ".scratch", "feature", "issues"), { recursive: true });
    writeFileSync(join(repo, ".scratch", "feature", "issues", "01-x.md"), "current\n", "utf8");

    const { model, toolResults } = makeReadingModel(".scratch/feature/issues/01-x.md");
    await runAgent({
      role: "verify",
      prompt: "verify the ticket against the pinned commit",
      model: model as never,
      cwd: repo,
      dsfHomeOverride: dsfHome,
      pinnedCommitSha: sha,
    });
    const observed = toolResults.join("\n");
    assert.ok(
      observed.includes("current"),
      `the state overlay must carry the live ticket; the model saw: ${observed.slice(0, 400)}`,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("verify dispatch: the working tree is not disturbed by the pinned checkout", async () => {
  const { repo, sha, dsfHome } = makeTempRepo();
  try {
    writeFileSync(join(repo, "uncommitted.test.ts"), "test\n", "utf8");
    const { model } = makeReadingModel("src/a.ts");
    await runAgent({
      role: "verify",
      prompt: "verify the ticket against the pinned commit",
      model: model as never,
      cwd: repo,
      dsfHomeOverride: dsfHome,
      pinnedCommitSha: sha,
    });
    assert.ok(
      existsSync(join(repo, "uncommitted.test.ts")),
      "the working tree must be left alone",
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});
