// Ticket `t11-commit-completeness/01` — the T11 commit-completeness
// classifier. The dispatch's newness guard checks that the commit is new and
// real; this module answers the other half: which of the worker tree's
// uncommitted paths are implementation the commit left behind?
//
// Observed in the sweep: the ticket-04 implement dispatch committed only
// `src/server.ts` and left the ticket's own `tests/server.test.ts`
// untracked, so the verify step's "17/17 green against commit 4c51018"
// counted 7 cases that the pinned commit did not contain.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  implementationDrift,
  isNoisePath,
  parsePorcelainStatus,
} from "../../lib/engine/t11-commit-completeness.ts";

test("parsePorcelainStatus: reads the status pair and the path", () => {
  const entries = parsePorcelainStatus(
    [" M src/server.ts", "?? tests/server.test.ts", "A  src/new.ts"].join("\0") + "\0",
  );
  assert.deepEqual(entries, [
    { path: "src/server.ts", tracked: true },
    { path: "tests/server.test.ts", tracked: false },
    { path: "src/new.ts", tracked: true },
  ]);
});

test("parsePorcelainStatus: a rename reads the new path and skips the original", () => {
  // The NUL-delimited form carries the original path in its own record.
  const entries = parsePorcelainStatus("R  new/name.ts\0old/name.ts\0");
  assert.deepEqual(entries, [{ path: "new/name.ts", tracked: true }]);
});

test("parsePorcelainStatus: blank and short records are ignored", () => {
  assert.deepEqual(parsePorcelainStatus("\0\0??\0"), []);
  assert.deepEqual(parsePorcelainStatus(""), []);
});

test("isNoisePath: dot-segment paths, dotfiles and dependency dirs are noise", () => {
  assert.equal(isNoisePath(".scratch/todo-app/issues/01-x.md"), true);
  assert.equal(isNoisePath(".gitignore"), true);
  assert.equal(isNoisePath(".todo.json"), true);
  assert.equal(isNoisePath("node_modules/express/index.js"), true);
  assert.equal(isNoisePath("dist/server.js"), true);
  assert.equal(isNoisePath("coverage/report.json"), true);
  assert.equal(isNoisePath("src/server.ts"), false);
  assert.equal(isNoisePath("tests/server.test.ts"), false);
});

test("implementationDrift: a tracked modification is drift", () => {
  const drift = implementationDrift([
    { path: "src/server.ts", tracked: true },
    { path: "README.md", tracked: true },
  ]);
  assert.deepEqual(drift, ["src/server.ts", "README.md"]);
});

test("implementationDrift: an untracked source file under a subdirectory is drift", () => {
  const drift = implementationDrift([
    { path: "tests/server.test.ts", tracked: false },
    { path: "src/lib/helper.ts", tracked: false },
  ]);
  assert.deepEqual(drift, ["tests/server.test.ts", "src/lib/helper.ts"]);
});

test("implementationDrift: the sweep's ticket-04 file is drift, the app's noise is not", () => {
  const drift = implementationDrift([
    { path: "tests/server.test.ts", tracked: false },
    { path: ".scratch/todo-app/issues/04-fr-2.md", tracked: false },
    { path: ".todo.json", tracked: false },
    { path: "node_modules/express/index.js", tracked: false },
    { path: "package.json", tracked: true },
  ]);
  assert.deepEqual(drift, ["tests/server.test.ts", "package.json"]);
});

test("implementationDrift: an untracked root-level file is not drift (known limitation)", () => {
  const drift = implementationDrift([
    { path: "notes.md", tracked: false },
    { path: "index.js", tracked: false },
  ]);
  assert.deepEqual(drift, []);
});

test("implementationDrift: an untracked non-source file under a subdirectory is not drift", () => {
  const drift = implementationDrift([
    { path: "fixtures/data.json", tracked: false },
    { path: "docs/notes.txt", tracked: false },
  ]);
  assert.deepEqual(drift, []);
});
