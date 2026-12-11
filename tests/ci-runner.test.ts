import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ciStepsFromPackage,
  readPackageScripts,
  runCi,
  runCiStep,
  runShellCommand,
  sha256hex,
  writeCiArtifacts,
} from "../lib/ci-runner.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-ci-runner-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("runShellCommand: captures stdout and exit code 0 for a passing command", async () => {
  const dir = makeTempDir();
  try {
    const run = await runShellCommand("node -e \"console.log('hello')\"", dir);
    assert.equal(run.exit_code, 0);
    assert.equal(run.stdout.trim(), "hello");
  } finally {
    cleanup();
  }
});

test("runShellCommand: captures stderr and a non-zero exit code for a failing command", async () => {
  const dir = makeTempDir();
  try {
    const run = await runShellCommand("node -e \"console.error('boom'); process.exit(3)\"", dir);
    assert.equal(run.exit_code, 3);
    assert.equal(run.stderr.trim(), "boom");
  } finally {
    cleanup();
  }
});

test("runShellCommand: a command that cannot be spawned reports exit_code null", async () => {
  const missingDir = join(tmpdir(), "l3sf-ci-runner-does-not-exist");
  const run = await runShellCommand("node -e \"\"", missingDir);
  assert.equal(run.exit_code, null);
});

test("runCi: runs every step in order and marks ok by exit code", async () => {
  const dir = makeTempDir();
  try {
    const results = await runCi(
      [
        { name: "typecheck", command: "node -e \"\"", kind: "static-analysis" },
        { name: "test", command: "node -e \"process.exit(1)\"", kind: "test" },
      ],
      dir,
    );
    assert.equal(results.length, 2);
    assert.equal(results[0]?.ok, true);
    assert.equal(results[1]?.ok, false);
    assert.equal(results[1]?.exit_code, 1);
    assert.equal(results[1]?.name, "test");
  } finally {
    cleanup();
  }
});

test("runCi: stopOnError stops after the first failing step", async () => {
  const dir = makeTempDir();
  try {
    const results = await runCi(
      [
        { name: "typecheck", command: "node -e \"process.exit(1)\"", kind: "static-analysis" },
        { name: "test", command: "node -e \"console.log('not reached')\"", kind: "test" },
      ],
      dir,
      { stopOnError: true },
    );
    assert.equal(results.length, 1);
    assert.equal(results[0]?.name, "typecheck");
  } finally {
    cleanup();
  }
});

test("runCiStep: a missing command is reported with an infrastructure-classified shape", async () => {
  const dir = makeTempDir();
  try {
    const r = await runCiStep(
      { name: "test", command: "this-command-should-not-exist-xyz", kind: "test" },
      dir,
    );
    assert.equal(r.ok, false);
  } finally {
    cleanup();
  }
});

test("ciStepsFromPackage: derives steps from package.json scripts with stable kinds and order", () => {
  const steps = ciStepsFromPackage({
    typecheck: "tsc --noEmit",
    lint: "eslint .",
    test: "vitest run",
    build: "vite build",
  });
  assert.deepEqual(
    steps.map((s) => s.name),
    ["typecheck", "lint", "test", "build"],
  );
  assert.deepEqual(
    steps.map((s) => s.kind),
    ["static-analysis", "static-analysis", "test", "implementation"],
  );
  assert.equal(steps[0]?.command, "npm run typecheck");
});

test("ciStepsFromPackage: includes an install step first when present", () => {
  const steps = ciStepsFromPackage({ install: "npm ci", test: "jest" });
  assert.deepEqual(
    steps.map((s) => s.name),
    ["install", "test"],
  );
  assert.equal(steps[0]?.kind, "dependency");
});

test("sha256hex: is a deterministic sha256 hex digest", () => {
  assert.equal(
    sha256hex("hello"),
    "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  );
});

test("writeCiArtifacts: writes build-log and test-report files and returns resolved artifacts", async () => {
  const dir = makeTempDir();
  try {
    const steps = [
      {
        name: "typecheck",
        command: "npm run typecheck",
        kind: "static-analysis" as const,
        ok: true,
        exit_code: 0,
        stdout: "ok",
        stderr: "",
        duration_ms: 5,
      },
      {
        name: "test",
        command: "npm run test",
        kind: "test" as const,
        ok: true,
        exit_code: 0,
        stdout: "all pass",
        stderr: "",
        duration_ms: 6,
      },
    ];
    const artifactDir = join(dir, ".scratch", "l3sf-v0", "ci", "06");
    const artifacts = await writeCiArtifacts(artifactDir, "06-x", steps, "2025-01-01T00:00:00Z");

    const buildLogPath = join(artifactDir, "build.log");
    const testReportPath = join(artifactDir, "test-report.log");
    assert.equal(existsSync(buildLogPath), true);
    assert.equal(existsSync(testReportPath), true);
    assert.match(readFileSync(buildLogPath, "utf8"), /all pass/);
    assert.match(readFileSync(testReportPath, "utf8"), /06-x/);

    assert.deepEqual(
      artifacts.map((a) => a.type),
      ["build-log", "test-report"],
    );
    for (const a of artifacts) {
      // The CI runner writes canonical artifacts (uri + sha); the inline
      // artifact variant is a refine-only delivery shape.
      const canonical = a as {
        uri: string;
        content_sha256: string;
        created_at: string;
      };
      assert.match(canonical.uri, /^file:\/\//);
      assert.equal(canonical.content_sha256, sha256hex(readFileSync(canonical.uri.slice("file://".length), "utf8")));
      assert.equal(canonical.created_at, "2025-01-01T00:00:00Z");
    }
  } finally {
    cleanup();
  }
});

test("readPackageScripts: returns null when no package.json (Bug 04)", async () => {
  const dir = makeTempDir();
  try {
    const scripts = await readPackageScripts(dir);
    assert.equal(scripts, null);
  } finally {
    cleanup();
  }
});

test("readPackageScripts: returns the scripts field of a valid package.json (Bug 04)", async () => {
  const dir = makeTempDir();
  try {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "demo",
        scripts: { install: "npm ci", test: "node --test", typecheck: "tsc" },
      }),
    );
    const scripts = await readPackageScripts(dir);
    assert.deepEqual(scripts, { install: "npm ci", test: "node --test", typecheck: "tsc" });
    // Round-trip into ciStepsFromPackage to prove the wiring end-to-end.
    const steps = ciStepsFromPackage(scripts!);
    assert.equal(steps.length, 3);
    assert.equal(steps[0]?.name, "install");
    assert.equal(steps[1]?.name, "typecheck");
    assert.equal(steps[2]?.name, "test");
  } finally {
    cleanup();
  }
});

test("readPackageScripts: returns null for malformed JSON (Bug 04)", async () => {
  const dir = makeTempDir();
  try {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "package.json"), "{ not json");
    const scripts = await readPackageScripts(dir);
    assert.equal(scripts, null);
  } finally {
    cleanup();
  }
});