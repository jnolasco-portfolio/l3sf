// L3SF harness gate (ticket 18) unit tests. The gate is the engine's per-command
// policy layer that ships as `.opencode/plugins/l3sf-gate.ts` (via
// `OPENCODE_CONFIG_CONTENT.plugin`) once opencode ships only flat *visibility*
// permissions. This module is the pure policy — no opencode dependency — so the
// allow/deny tables in `harness-permissions.ts` are unit-testable here.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  evaluateBashCommand,
  evaluateEditPath,
  evaluateWritePath,
  matchesPolicyPattern,
  normalizeBashSegments,
} from "../../lib/engine/harness-gate.ts";

test("gate: normalizeBashSegments strips bin prefixes, chained segments, and noise", () => {
  assert.deepEqual(normalizeBashSegments("  git status "), ["git status"]);
  assert.deepEqual(normalizeBashSegments("/usr/bin/git status"), ["git status"]);
  assert.deepEqual(normalizeBashSegments("/usr/bin/env node --version"), ["node --version"]);
  assert.deepEqual(normalizeBashSegments("git status && /bin/rm -rf /x"), [
    "git status",
    "rm -rf /x",
  ]);
  assert.deepEqual(normalizeBashSegments("tsc\nnpm test"), ["tsc", "npm test"]);
  assert.deepEqual(normalizeBashSegments("   \n\t "), []);
});

test("gate: matchesPolicyPattern handles wildcards, prefixes, and exacts", () => {
  assert.equal(matchesPolicyPattern("*", "anything at all"), true);
  assert.equal(matchesPolicyPattern("git diff *", "git diff --cached"), true);
  assert.equal(matchesPolicyPattern(".scratch/*/spec.md", ".scratch/todo-app/spec.md"), true);
  assert.equal(matchesPolicyPattern(".scratch/*/spec.md", "src/index.ts"), false);
  // Plain (wildcard-free) pattern is a whitespace-delimited prefix.
  assert.equal(matchesPolicyPattern("git status", "git status"), true);
  assert.equal(matchesPolicyPattern("git status", "git status --short"), true);
  assert.equal(matchesPolicyPattern("git status", "git statusx"), false);
  assert.equal(matchesPolicyPattern("pwd", "pwdx"), false);
});

test("gate: implement bash allows the git/npm/tsx grammar and denies dangerous commands", () => {
  assert.equal(evaluateBashCommand("implement", "git status").ok, true);
  assert.equal(evaluateBashCommand("implement", 'git commit -m "fix"').ok, true);
  assert.equal(evaluateBashCommand("implement", "npm test").ok, true);
  assert.equal(evaluateBashCommand("implement", "npx tsc --noEmit").ok, true);
  assert.equal(evaluateBashCommand("implement", "git push origin main").ok, false);
  assert.equal(evaluateBashCommand("implement", "git reset --hard").ok, false);
  assert.equal(evaluateBashCommand("implement", "rm -rf /").ok, false);
  // Chained segments must ALL be allowed.
  assert.equal(
    evaluateBashCommand("implement", "git status && /usr/bin/rm -rf /tmp/x").ok,
    false,
  );
  assert.equal(evaluateBashCommand("implement", "npm run typecheck && npx tsc --noEmit").ok, true);
  // Read-only display tools (E2E friction: the worker pipes `git show ... | head`).
  assert.equal(evaluateBashCommand("implement", "git show HEAD:tests/bootstrap.sh | head -20").ok, true);
  assert.equal(evaluateBashCommand("implement", "cat package.json").ok, true);
  assert.equal(evaluateBashCommand("implement", "tail -n 5 src/index.ts").ok, true);
  assert.equal(evaluateBashCommand("implement", "grep -n healthz src/app.ts").ok, true);
  assert.equal(evaluateBashCommand("implement", "   ").ok, false);
});

test("gate: read-only roles have no effective bash surface", () => {
  for (const role of ["triage", "review"]) {
    assert.equal(evaluateBashCommand(role, "git status").ok, false);
    assert.equal(evaluateBashCommand(role, "pwd").ok, false);
  }
});

test("gate: refine write is restricted to .scratch/<feature>/spec.md", () => {
  assert.equal(evaluateWritePath("refine", ".scratch/todo-app/spec.md").ok, true);
  assert.equal(evaluateWritePath("refine", ".scratch/todo-app/docs/spec.md").ok, false);
  assert.equal(evaluateWritePath("refine", "spec.md").ok, false);
  assert.equal(evaluateWritePath("refine", "src/index.ts").ok, false);
});

test("gate: verify bash surface matches l3sf-verify (broad git, sha256sum, tsc, npm)", () => {
  assert.equal(evaluateBashCommand("verify", "git reset --hard HEAD~1").ok, true);
  assert.equal(evaluateBashCommand("verify", "git push origin main").ok, true);
  assert.equal(evaluateBashCommand("verify", "sha256sum spec.md").ok, true);
  assert.equal(evaluateBashCommand("verify", "tsc --noEmit").ok, true);
  assert.equal(evaluateBashCommand("verify", "cat package.json").ok, true);
  assert.equal(evaluateBashCommand("verify", "grep -c error test.log").ok, true);
  assert.equal(evaluateBashCommand("verify", "rm -rf /").ok, false);
});

test("gate: merge allows merge plumbing and gh-pr reads, denies pushes and pr merges", () => {
  assert.equal(evaluateBashCommand("merge", "git merge --ff-only integration").ok, true);
  assert.equal(evaluateBashCommand("merge", "git branch --list").ok, true);
  assert.equal(evaluateBashCommand("merge", "gh pr view 12").ok, true);
  assert.equal(evaluateBashCommand("merge", "git log --oneline | head -5").ok, true);
  assert.equal(evaluateBashCommand("merge", "git push origin master").ok, false);
  assert.equal(evaluateBashCommand("merge", "gh pr merge 12").ok, false);
});

test("gate: edit surface follows each role's policy", () => {
  assert.equal(evaluateEditPath("implement", "src/index.ts").ok, true);
  assert.equal(evaluateEditPath("implement", ".scratch/todo-app/spec.md").ok, true);
  assert.equal(evaluateEditPath("triage", "src/index.ts").ok, false);
  assert.equal(evaluateEditPath("refine", "src/index.ts").ok, false);
});