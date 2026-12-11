// CLI-driven test for the production merge leg (2026-09-25 sweep fix). The
// merge subgraph is deterministic — no LLM, no replay driver — so this drives
// the real `bin/l3sf.ts` binary against a seeded real-git temp repo whose
// ticket is already at `ready-to-merge` with a full audit trail (T11 → T26).
// `dispatch 02` must auto-resolve the `GitRepository` from the workspace,
// merge the ticket's feature branch into the current branch, and apply T28
// (ready-to-merge → done) with the merge-record evidence the gate requires.
//
// This is the exact path that refused with `SPAWN_FAILED — merge subgraph
// requires a Repository seam` before the fix.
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
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const COMMIT_SHA = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-merge-dispatch-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runL3sf(dir: string, ...args: string[]): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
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

function auditEvents(content: string): Array<Record<string, unknown>> {
  const section = content.split(/^##\s+Audit\s*$/m)[1] ?? "";
  return section
    .split(/\r?\n/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 0)
    .map((l: string) => JSON.parse(l) as Record<string, unknown>);
}

// Seeds a temp git repo at `ready-to-merge` for ticket 02 under `feature`: an
// implementation branch `feat/<feature>/02` off `master` (the fixture's default
// branch, no l3sf.config.json) plus a ticket whose audit trail records the T11
// implementation commit and the T18/T20/T26 approvals the T28 gate resolves.
// The per-test feature keeps LangGraph threadIds (`<feature>-<NN>`) isolated so
// a previous run's checkpoint can never resume the next test's merge.
function seedRepoAndTicket(dir: string, feature: string): void {
  execSync("git init", { cwd: dir, stdio: "ignore" });
  execSync("git config user.email 'test@example.com'", { cwd: dir, stdio: "ignore" });
  execSync("git config user.name 'Test User'", { cwd: dir, stdio: "ignore" });

  writeFileSync(join(dir, "README.md"), "# todo app\n");
  execSync("git add README.md", { cwd: dir, stdio: "ignore" });
  execSync("git commit -m 'init'", { cwd: dir, stdio: "ignore" });
  execSync("git branch -M master", { cwd: dir, stdio: "ignore" });

  // The ticket's implementation branch — the `feat/<feature>/<NN>` convention
  // the dispatch derives from ticketScope.
  const branch = `feat/${feature}/02`;
  execSync(`git checkout -b ${branch}`, { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "clear-done.ts"), "export const clear = () => true;\n");
  execSync("git add clear-done.ts", { cwd: dir, stdio: "ignore" });
  execSync("git commit -m 'feat: implement clear-done (02)'", { cwd: dir, stdio: "ignore" });
  execSync("git checkout master", { cwd: dir, stdio: "ignore" });

  const issuesDir = join(dir, ".scratch", feature, "issues");
  mkdirSync(issuesDir, { recursive: true });
  const ticketId = `.scratch/${feature}/issues/02-clear-done-todos.md`;
  const body = `Status: ready-to-merge

- [ ] \`clear\` removes all done todos from \`.todo.json\`
- [ ] \`clear\` with no done todos does nothing (exits 0)
- [ ] Open todos remain unchanged after \`clear\`

## Audit
${JSON.stringify({
  event_id: "evt-t11",
  ticket_id: ticketId,
  event_type: "transition",
  transition_id: "T11",
  from_state: "ready-to-implement",
  to_state: "ready-for-ci",
  actor_type: "agent",
  actor_id: "l3sf-implement",
  operation_id: "implement-02",
  reason:
    `Implemented clear-done per spec v1.0.0. [commit: ${COMMIT_SHA}; spec 1.0.0; acceptance criteria 1.0.0]`,
  evidence_refs: [{ artifact_id: `commit-${COMMIT_SHA}` }],
  timestamp: "2026-09-25T01:00:00.000Z",
})}
${JSON.stringify({
  event_id: "evt-t18",
  ticket_id: ticketId,
  event_type: "transition",
  transition_id: "T18",
  from_state: "ready-for-review",
  to_state: "ready-for-verify",
  actor_type: "agent",
  actor_id: "l3sf-review",
  operation_id: "review-02",
  reason: "approved",
  evidence_refs: [{ artifact_id: "review-t02-v1" }],
  timestamp: "2026-09-25T01:05:00.000Z",
})}
${JSON.stringify({
  event_id: "evt-t20",
  ticket_id: ticketId,
  event_type: "transition",
  transition_id: "T20",
  from_state: "ready-for-verify",
  to_state: "awaiting-human-decision",
  actor_type: "agent",
  actor_id: "l3sf-verify",
  operation_id: "verify-02",
  reason: "verified",
  evidence_refs: [{ artifact_id: "verification-t02" }],
  timestamp: "2026-09-25T01:06:00.000Z",
})}
${JSON.stringify({
  event_id: "evt-t26",
  ticket_id: ticketId,
  event_type: "transition",
  transition_id: "T26",
  from_state: "awaiting-human-decision",
  to_state: "ready-to-merge",
  actor_type: "human",
  actor_id: "human-answer-gate",
  operation_id: "answer-gate-02",
  reason: "ship",
  evidence_refs: [{ artifact_id: "approval-t02" }],
  timestamp: "2026-09-25T01:07:00.000Z",
})}
`;
  writeFileSync(join(issuesDir, "02-clear-done-todos.md"), body, "utf8");
}

test("dispatch: merge role on ready-to-merge merges the ticket branch and applies T28 -> done", () => {
  const dir = makeTempDir();
  const feature = "todo-app-merge-ok";
  try {
    seedRepoAndTicket(dir, feature);

    const result = runL3sf(dir, "dispatch", "02", `--feature=${feature}`, `--cwd=${dir}`);

    assert.equal(
      result.status,
      0,
      `expected T28 applied; got ${result.status}\nstderr: ${result.stderr}`,
    );
    const summary = JSON.parse(result.stdout.trim()) as {
      kind: string;
      transition_id: string;
      from_state: string;
      to_state: string;
    };
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T28");
    assert.equal(summary.from_state, "ready-to-merge");
    assert.equal(summary.to_state, "done");

    // The ticket file reached the terminal state.
    const ticketPath = join(dir, ".scratch", feature, "issues", "02-clear-done-todos.md");
    const content = readFileSync(ticketPath, "utf8");
    assert.match(content, /^Status: done\s*$/m, "ticket must be closed as done");

    // The T28 event carries the merge-record binding with the real evidence ids.
    const events = auditEvents(content);
    const t28 = events.find((e) => e.transition_id === "T28");
    assert.ok(t28, "a T28 transition event must be recorded");
    const reason = String(t28?.reason ?? "");
    assert.match(reason, /\[merge: succeeded; ticket /);
    assert.match(reason, /review review-t02-v1/);
    assert.match(reason, /verification verification-t02/);
    assert.match(reason, /human_approval approval-t02/);

    // The merge happened in git: master points at a merge commit with the
    // feature branch as a parent.
    const head = execSync("git rev-parse master", { cwd: dir }).toString().trim();
    const parentCount = execSync(`git rev-list --parents -n 1 ${head}`, { cwd: dir })
      .toString().trim().split(/\s+/).length;
    assert.equal(parentCount, 3, "master must contain a two-parent merge commit");
    const branchName = `feat/${feature}/02`;
    const branchHead = execSync(`git rev-parse ${branchName}`, { cwd: dir }).toString().trim();
    // The feature branch's commit must be an ancestor of the merge (exit 0).
    execSync(`git merge-base --is-ancestor ${branchHead} master`, { cwd: dir, stdio: "ignore" });
  } finally {
    cleanup();
  }
});

test("dispatch: merge role refuses cleanly when the ticket branch has no mergeable content (T29)", () => {
  const dir = makeTempDir();
  const feature = "todo-app-merge-refuse";
  try {
    seedRepoAndTicket(dir, feature);
    // Remove the implementation branch so the merge cannot happen: the engine
    // must route to T29 (human decision), not refute with SPAWN_FAILED.
    execSync("git branch -D feat/todo-app-merge-refuse/02", { cwd: dir, stdio: "ignore" });

    const result = runL3sf(dir, "dispatch", "02", `--feature=${feature}`, `--cwd=${dir}`);

    assert.equal(
      result.status,
      0,
      `expected T29 applied; got ${result.status}\nstderr: ${result.stderr}`,
    );
    const summary = JSON.parse(result.stdout.trim()) as {
      kind: string;
      transition_id: string;
      to_state: string;
    };
    assert.equal(summary.transition_id, "T29");
    assert.equal(summary.to_state, "awaiting-human-decision");

    const ticketPath = join(dir, ".scratch", feature, "issues", "02-clear-done-todos.md");
    const content = readFileSync(ticketPath, "utf8");
    assert.match(content, /^Status: awaiting-human-decision\s*$/m);
    const events = auditEvents(content);
    const t29 = events.find((e) => e.transition_id === "T29");
    assert.ok(t29, "a T29 transition event must be recorded");
    assert.match(String(t29?.reason ?? ""), /merge: human_decision_required/);
  } finally {
    cleanup();
  }
});