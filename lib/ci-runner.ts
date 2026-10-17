// Inline CI runner (spec ID #13, #29; ticket 06).
//
// Current scope stubs CI inline: the Orchestrator runs static checks and tests
// directly via `bash` rather than dispatching to a remote CI service. This
// module executes the CI recipe (a list of `CiStepDefinition`s), captures the
// raw results as `CiStepResult`s, and persists the captured output as
// `test-report` / `build-log` output artifacts so the CI result can be recorded
// as transition evidence (T13/T14 require those artifact types).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { CiFailureClassification, CiStepResult } from "./ci-classification.ts";
import type { OutputArtifact } from "./engine/envelope.ts";

export interface CiStepDefinition {
  name: string;
  command: string;
  // How a failure of this step is classified (the Orchestrator tags each step:
  // typecheck -> static-analysis, tests -> test, install -> dependency, etc.).
  kind: CiFailureClassification;
}

export interface CiRunOptions {
  stopOnError?: boolean;
}

export interface ShellRun {
  // null when the command could not be spawned at all (e.g. bad cwd).
  exit_code: number | null;
  stdout: string;
  stderr: string;
  duration_ms: number;
}

// Runs `command` in `cwd` through `/bin/sh -c`, capturing stdout, stderr, exit
// code, and duration. Resolves (never rejects) so a failed step is data, not a
// thrown error — the Orchestrator classifies the failure instead of crashing.
export function runShellCommand(command: string, cwd: string): Promise<ShellRun> {
  return new Promise((resolvePromise) => {
    const start = Date.now();
    let stdout = "";
    let stderr = "";
    let settled = false;

    const settle = (run: ShellRun): void => {
      if (settled) return;
      settled = true;
      resolvePromise(run);
    };

    let child;
    try {
      child = spawn(command, {
        cwd,
        shell: "/bin/sh",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      settle({
        exit_code: null,
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
        duration_ms: Date.now() - start,
      });
      return;
    }

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      // A spawn-level error (e.g. ENOENT cwd) has no exit code.
      settle({
        exit_code: null,
        stdout,
        stderr: err instanceof Error ? err.message : String(err),
        duration_ms: Date.now() - start,
      });
    });
    child.on("close", (code: number | null) => {
      settle({
        exit_code: code,
        stdout,
        stderr,
        duration_ms: Date.now() - start,
      });
    });
  });
}

export async function runCiStep(
  def: CiStepDefinition,
  cwd: string,
): Promise<CiStepResult> {
  const run = await runShellCommand(def.command, cwd);
  return {
    name: def.name,
    command: def.command,
    kind: def.kind,
    ok: run.exit_code === 0,
    exit_code: run.exit_code,
    stdout: run.stdout,
    stderr: run.stderr,
    duration_ms: run.duration_ms,
  };
}

// Runs every step in the recipe sequentially against `cwd`. By default every
// step runs (the full picture helps classification — the first failing step is
// the likely root cause); `stopOnError` short-circuits after the first failure.
export async function runCi(
  defs: readonly CiStepDefinition[],
  cwd: string,
  opts: CiRunOptions = {},
): Promise<CiStepResult[]> {
  const results: CiStepResult[] = [];
  for (const def of defs) {
    const result = await runCiStep(def, cwd);
    results.push(result);
    if (opts.stopOnError === true && !result.ok) break;
  }
  return results;
}

// The default current-scope CI recipe for a project that declares script hooks.
// Install first (a dependency failure is the root cause of every later step),
// then the static checks, then the tests, then the build. The Orchestrator may
// substitute its own recipe; this is the convention the classifier trusts.
export function ciStepsFromPackage(
  scripts: Readonly<Record<string, string>>,
): CiStepDefinition[] {
  const steps: CiStepDefinition[] = [];
  if (typeof scripts["install"] === "string") {
    steps.push({ name: "install", command: "npm install", kind: "dependency" });
  }
  if (typeof scripts["typecheck"] === "string") {
    steps.push({ name: "typecheck", command: "npm run typecheck", kind: "static-analysis" });
  }
  if (typeof scripts["lint"] === "string") {
    steps.push({ name: "lint", command: "npm run lint", kind: "static-analysis" });
  }
  if (typeof scripts["test"] === "string") {
    steps.push({ name: "test", command: "npm run test", kind: "test" });
  }
  if (typeof scripts["build"] === "string") {
    steps.push({ name: "build", command: "npm run build", kind: "implementation" });
  }
  return steps;
}

// Read the `scripts` field of `<cwd>/package.json`. Returns `null` when
// the file is absent, unreadable, or not valid JSON. The CI dispatcher
// uses this to derive a recipe (Bug 04 fix): a target with no
// `package.json` keeps the historical empty-recipe path (no steps
// to run, result `passed` with reason "no recipe"); a target with a
// `package.json` gets the real `ciStepsFromPackage` recipe so T14
// (CI failure) becomes reachable for any project whose `test` script
// exits non-zero.
export async function readPackageScripts(
  cwd: string,
): Promise<Readonly<Record<string, string>> | null> {
  const { readFile } = await import("node:fs/promises");
  const pkgPath = resolve(cwd, "package.json");
  let raw: string;
  try {
    raw = await readFile(pkgPath, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as { scripts?: unknown }).scripts !== "object" ||
    (parsed as { scripts: unknown }).scripts === null
  ) {
    return null;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(
    (parsed as { scripts: Record<string, unknown> }).scripts,
  )) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

export function sha256hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function formatStepLog(step: CiStepResult): string {
  const lines = [
    `## step: ${step.name}`,
    `kind: ${step.kind}`,
    `command: ${step.command}`,
    `exit_code: ${step.exit_code}`,
    `duration_ms: ${step.duration_ms}`,
  ];
  if (step.stdout.trim().length > 0) {
    lines.push("--- stdout ---", step.stdout);
  }
  if (step.stderr.trim().length > 0) {
    lines.push("--- stderr ---", step.stderr);
  }
  return lines.join("\n");
}

// Persists a CI run as output artifacts the decision procedure can reference:
// a `build-log` (every step) and a `test-report` (the test steps plus the run
// summary). Returns the two OutputArtifacts with sha256 content hashes.
export async function writeCiArtifacts(
  artifactDir: string,
  ticketId: string,
  steps: readonly CiStepResult[],
  createdAt: string,
): Promise<OutputArtifact[]> {
  await mkdir(artifactDir, { recursive: true });

  const buildLogPath = resolve(artifactDir, "build.log");
  const testReportPath = resolve(artifactDir, "test-report.log");

  const buildLogContent = `${steps.map(formatStepLog).join("\n\n")}\n`;
  const testSteps = steps.filter((s) => s.kind === "test");
  const testReportContent =
    `ticket_id: ${ticketId}\n` +
    `test steps: ${testSteps.length}\n` +
    `total steps: ${steps.length}\n` +
    `\n${testSteps.map(formatStepLog).join("\n\n")}\n`;

  await writeFile(buildLogPath, buildLogContent, "utf8");
  await writeFile(testReportPath, testReportContent, "utf8");

  return [
    {
      artifact_id: `${ticketId}-ci-build-log`,
      type: "build-log",
      uri: `file://${buildLogPath}`,
      content_sha256: sha256hex(buildLogContent),
      created_at: createdAt,
    },
    {
      artifact_id: `${ticketId}-ci-test-report`,
      type: "test-report",
      uri: `file://${testReportPath}`,
      content_sha256: sha256hex(testReportContent),
      created_at: createdAt,
    },
  ];
}