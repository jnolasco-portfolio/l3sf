// PinnedCheckoutWorkspace seam tests (ticket `implementation-ground-truth/04`).
//
// The exact-commit pin was a string comparison on a self-report: the verify
// role had no git tool, so it could not check out the commit it claimed to
// verify, and the CI runner executed against the working tree. A working
// tree carries files the commit does not, so the verification's headline
// evidence could describe a tree the commit could not reproduce.
//
// These tests pin the property that closes that hole: the checkout's tree
// IS the commit's tree.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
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

import {
  PinnedCheckoutError,
  PinnedCheckoutWorkspace,
  pinnedCheckoutPath,
} from "../../../../lib/engine/seams/workspace/pinned.ts";

/**
 * A repository whose first commit carries only `src/a.ts`. A later commit
 * adds `src/b.ts` and a test file. The first commit is the one a pin
 * names, so the checkout of it must not carry the later files.
 */
function makeTempRepo(): {
  repo: string;
  pinnedSha: string;
  l3sfHome: string;
} {
  const repo = mkdtempSync(join(tmpdir(), "l3sf-pinned-repo-"));
  const l3sfHome = mkdtempSync(join(tmpdir(), "l3sf-pinned-home-"));
  execSync("git init -q", { cwd: repo });
  execSync('git config user.name "L3SF Test"', { cwd: repo });
  execSync('git config user.email "l3sf-test@example.com"', { cwd: repo });
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "a.ts"), "export const a = 1;\n", "utf8");
  execSync("git add -A && git commit -qm first", { cwd: repo });
  execSync("git branch -M main", { cwd: repo });
  const pinnedSha = execSync("git rev-parse HEAD", { cwd: repo }).toString().trim();

  // A later commit the pin must NOT include.
  writeFileSync(join(repo, "src", "b.ts"), "export const b = 2;\n", "utf8");
  writeFileSync(join(repo, "later.test.ts"), "test\n", "utf8");
  execSync("git add -A && git commit -qm second", { cwd: repo });
  return { repo, pinnedSha, l3sfHome };
}

test("PinnedCheckoutWorkspace: the checkout carries exactly the pinned commit's tree", async () => {
  const { repo, pinnedSha, l3sfHome } = makeTempRepo();
  try {
    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha: pinnedSha, l3sfHome });
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    assert.equal(ws.sha, pinnedSha);
    assert.ok(existsSync(join(ws.path, "src", "a.ts")), "the pinned commit's file is present");
    assert.ok(
      !existsSync(join(ws.path, "src", "b.ts")),
      "a file a LATER commit added must not be in the pinned checkout",
    );
    assert.ok(
      !existsSync(join(ws.path, "later.test.ts")),
      "a file a LATER commit added must not be in the pinned checkout",
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: an untracked file in the working tree is invisible", async () => {
  const { repo, pinnedSha, l3sfHome } = makeTempRepo();
  try {
    // The exact shape of the 2026-10-20 defect: the implement dispatch
    // wrote the ticket's own test file and never committed it.
    writeFileSync(join(repo, "uncommitted.test.ts"), "test\n", "utf8");
    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha: pinnedSha, l3sfHome });
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    assert.ok(
      !existsSync(join(ws.path, "uncommitted.test.ts")),
      "an untracked file in the working tree must not be visible in the checkout",
    );
    await assert.rejects(
      () => ws.readFile("uncommitted.test.ts"),
      "reading the untracked file through the checkout must fail",
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: the L3SF state directory is the current one", async () => {
  const { repo, pinnedSha, l3sfHome } = makeTempRepo();
  try {
    // The state at the pinned commit, and the state now. The role must read
    // the current one — the live ticket with its audit trail.
    mkdirSync(join(repo, ".scratch", "feature", "issues"), { recursive: true });
    writeFileSync(join(repo, ".scratch", "feature", "issues", "01.md"), "old\n", "utf8");
    execSync("git add -A && git commit -qm state", { cwd: repo });
    writeFileSync(join(repo, ".scratch", "feature", "issues", "01.md"), "current\n", "utf8");

    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha: pinnedSha, l3sfHome });
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    const read = await ws.readFile(".scratch/feature/issues/01.md");
    assert.equal(read, "current\n", "the state overlay carries the live ticket");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: dependencies are linked when the repository does not track them", async () => {
  const { repo, pinnedSha, l3sfHome } = makeTempRepo();
  try {
    // A repository that gitignores its dependencies: the checkout has none,
    // and the verification's commands would fail before they ran.
    mkdirSync(join(repo, "node_modules", "some-dep"), { recursive: true });
    writeFileSync(join(repo, "node_modules", "some-dep", "index.js"), "module.exports = 1;\n", "utf8");
    writeFileSync(join(repo, ".gitignore"), "node_modules\n", "utf8");
    execSync("git add -A && git commit -qm ignore-deps", { cwd: repo });

    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha: pinnedSha, l3sfHome });
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    assert.ok(
      existsSync(join(ws.path, "node_modules", "some-dep", "index.js")),
      "the dependencies must be reachable from the checkout",
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: a repository that tracks its dependencies needs no link", async () => {
  const { repo, l3sfHome } = makeTempRepo();
  try {
    mkdirSync(join(repo, "node_modules", "tracked-dep"), { recursive: true });
    writeFileSync(join(repo, "node_modules", "tracked-dep", "index.js"), "module.exports = 1;\n", "utf8");
    execSync("git add -A && git commit -qm tracked-deps", { cwd: repo });
    const sha = execSync("git rev-parse HEAD", { cwd: repo }).toString().trim();

    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha, l3sfHome });
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    assert.ok(existsSync(join(ws.path, "node_modules", "tracked-dep", "index.js")));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: the checkout is removed from the repository", async () => {
  const { repo, pinnedSha, l3sfHome } = makeTempRepo();
  try {
    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha: pinnedSha, l3sfHome });
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    const path = ws.path;
    assert.ok(existsSync(path));
    await ws.remove();
    assert.ok(!existsSync(path), "the checkout directory must be gone");
    const worktrees = execSync("git worktree list", { cwd: repo }).toString();
    assert.ok(!worktrees.includes(path), "the worktree must be deregistered");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: a commit that does not resolve refuses with a typed error", async () => {
  const { repo, l3sfHome } = makeTempRepo();
  try {
    await assert.rejects(
      () => PinnedCheckoutWorkspace.create({ repoDir: repo, sha: "0".repeat(40), l3sfHome }),
      (err: unknown) => err instanceof PinnedCheckoutError,
      "a checkout that cannot be created must refuse, not fall back to the working tree",
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: an empty pin refuses with a typed error", async () => {
  const { repo, l3sfHome } = makeTempRepo();
  try {
    await assert.rejects(
      () => PinnedCheckoutWorkspace.create({ repoDir: repo, sha: "   ", l3sfHome }),
      (err: unknown) => err instanceof PinnedCheckoutError,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: the checkout's HEAD is the pinned commit", async () => {
  const { repo, pinnedSha, l3sfHome } = makeTempRepo();
  try {
    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha: pinnedSha, l3sfHome });
    assert.ok(ws !== null, "the checkout must be created in a git repository");
    const head = execSync("git rev-parse HEAD", { cwd: ws.path }).toString().trim();
    assert.equal(head, pinnedSha);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

test("PinnedCheckoutWorkspace: a target that is not a git repository has no pin to enforce", async () => {
  const plain = mkdtempSync(join(tmpdir(), "l3sf-pinned-plain-"));
  const l3sfHome = mkdtempSync(join(tmpdir(), "l3sf-pinned-plain-home-"));
  try {
    const ws = await PinnedCheckoutWorkspace.create({
      repoDir: plain,
      sha: "abc1234",
      l3sfHome,
    });
    assert.equal(
      ws,
      null,
      "a directory that is not a git repository has no pinned commit; the dispatch proceeds against the working tree",
    );
  } finally {
    rmSync(plain, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});

// --- the checkout's path (ticket `implementation-ground-truth/05`) ---------
//
// The `send` module that Express's `res.sendFile` delegates to refuses a
// path with a dot-directory component when no `root` option is given. The
// checkout used to live under `<L3SF_HOME>/.worktrees/`, so every
// `res.sendFile` route in the target 404'd while every `express.static`
// route worked. The CI gate failed a commit that was perfectly good.

test("PinnedCheckoutWorkspace: the checkout path has no dot component", () => {
  const path = pinnedCheckoutPath("abc1234");
  const components = path.split("/").filter((c) => c.length > 0);
  for (const component of components) {
    assert.ok(
      !component.startsWith("."),
      `the checkout path must have no dot component: ${path}`,
    );
  }
});

test("PinnedCheckoutWorkspace: the checkout path is outside the target's tree", () => {
  const path = pinnedCheckoutPath("abc1234");
  assert.ok(
    !path.includes(".scratch"),
    `the checkout must not sit inside the target's state directory: ${path}`,
  );
});

test("PinnedCheckoutWorkspace: the checkout is created at a path with no dot component", async () => {
  const { repo, pinnedSha, l3sfHome } = makeTempRepo();
  try {
    const ws = await PinnedCheckoutWorkspace.create({ repoDir: repo, sha: pinnedSha, l3sfHome });
    assert.ok(ws !== null);
    for (const component of ws!.path.split("/").filter((c) => c.length > 0)) {
      assert.ok(
        !component.startsWith("."),
        `the created checkout path must have no dot component: ${ws!.path}`,
      );
    }
    await ws!.remove();
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(l3sfHome, { recursive: true, force: true });
  }
});
