// The npm test script enumerates the test files explicitly. That is fine,
// but it means a new test file that nobody adds to the list is a test file
// that never runs — and CI stays green.
//
// This is not hypothetical: the anti-thrash guards' suite was written, was
// green under `node --test`, and was absent from the list — its 25 tests had
// never run. The guards themselves are gone now; the registration check is
// what caught the omission.
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

function testFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...testFilesUnder(full));
    } else if (entry.endsWith(".test.ts")) {
      out.push(relative(REPO_ROOT, full).split(sep).join("/"));
    }
  }
  return out;
}

test("suite-registration: every test file on disk is in the npm test script", () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  const script = pkg.scripts["test"] ?? "";
  const onDisk = testFilesUnder(join(REPO_ROOT, "tests"));
  const missing = onDisk.filter((file) => !script.includes(file));
  assert.deepEqual(
    missing,
    [],
    `these test files are not in the npm test script and would never run: ${missing.join(", ")}`,
  );
});

test("suite-registration: the npm test script names no file that is not on disk", () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  const script = pkg.scripts["test"] ?? "";
  const named = [...script.matchAll(/tests\/[^\s]+\.test\.ts/g)].map((m) => m[0]);
  const onDisk = new Set(testFilesUnder(join(REPO_ROOT, "tests")));
  const missing = named.filter((file) => !onDisk.has(file));
  assert.deepEqual(
    missing,
    [],
    `the npm test script names test files that do not exist: ${missing.join(", ")}`,
  );
});
