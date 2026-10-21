// Glob matching (ticket `implement-tool-surface/05`).
//
// The case in the third test is the one that made a model believe a
// repository was empty. It searched for `src/**/*.ts`, got nothing, wrote
// `src/server.ts` from memory, and destroyed the committed implementation it
// was supposed to extend. It then spent fourteen steps recovering.
//
// The defect existed in two places — the engine's tool surface and the
// off-engine MCP bridge each carried their own copy of the translation — so
// a fix in one left the other broken. There is one implementation now.

import { test } from "node:test";
import assert from "node:assert/strict";

import { globMatch, globToRegExpSource } from "../lib/glob.ts";

test("glob: `**` spans zero or more path segments", () => {
  // THE case. `src/**/*.ts` must match `src/server.ts`: a model that got
  // nothing here concluded the directory did not exist and overwrote a
  // committed file.
  assert.equal(
    globMatch("src/**/*.ts", "src/server.ts"),
    true,
    "`**/` must match zero directories",
  );
  assert.equal(globMatch("src/**/*.ts", "src/deep/nested/x.ts"), true);
  assert.equal(globMatch("src/**/*.ts", "src/deep/x.ts"), true);
});

test("glob: a leading `**/` matches a file at the root", () => {
  assert.equal(globMatch("**/*.ts", "server.ts"), true);
  assert.equal(globMatch("**/*.ts", "src/server.ts"), true);
  assert.equal(globMatch("**/*.ts", "a/b/c.ts"), true);
});

test("glob: a single `*` still spans no path segment", () => {
  assert.equal(globMatch("src/*.ts", "src/server.ts"), true);
  assert.equal(globMatch("src/*.ts", "src/deep/x.ts"), false);
});

test("glob: a trailing `**` still spans everything below", () => {
  assert.equal(globMatch("src/**", "src/server.ts"), true);
  assert.equal(globMatch("src/**", "src/deep/x.ts"), true);
  assert.equal(globMatch("src/**", "other/x.ts"), false);
});

test("glob: `**` in the middle of a name spans the rest of the name", () => {
  assert.equal(globMatch("src/server**.ts", "src/server.ts"), true);
});

test("glob: ordinary patterns still work", () => {
  assert.equal(globMatch("tests/*.ts", "tests/cli.test.ts"), true);
  assert.equal(globMatch("*.md", "README.md"), true);
  assert.equal(globMatch("*.md", "docs/README.md"), false);
  assert.equal(globMatch("src/?.ts", "src/a.ts"), true);
  assert.equal(globMatch("src/?.ts", "src/ab.ts"), false);
});

test("glob: a leading `./` on the path is ignored", () => {
  assert.equal(globMatch("src/*.ts", "./src/server.ts"), true);
});

test("glob: the translation is available on its own", () => {
  assert.equal(globToRegExpSource("src/**/*.ts"), "src/(?:[^/]+/)*[^/]*\\.ts");
});
