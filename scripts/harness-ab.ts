// The harness A/B: L3SF's own harness against opencode, on one task.
//
// The measurement that motivated the harness-migration plan was confounded
// four ways, and every one of the four was a defect in THIS harness rather
// than in the thing it measured:
//
//   1. It ran against a model route whose serving arguments differed from
//      the repository's configured route — reasoning on against reasoning
//      off — and did not record the route with the results.
//   2. It scored a run as a success when the suite was green, which does
//      not require a commit.
//   3. It ran opencode with its own repeated-failure detector
//      (`doom_loop`) switched off, because that detector is a permission.
//   4. It gave opencode a shell allowlist L3SF does not impose.
//
// This script fixes all four and is the thing the plan says belongs in the
// repository. Every line it prints carries the route, the engine commit
// and the outcome, so a result can never be separated from the
// configuration that produced it.
//
// Usage:
//
//   npx tsx scripts/harness-ab.ts --target <path> --arm <arm> [--runs 1,2,3]
//                                 [--base <sha>] [--feature <slug>]
//                                 [--route <host:port>] [--engine <path>]
//
// The target must be a git repository holding the task. The harness resets
// it to `--base` before each run and scores the result on L3SF's own T11
// criterion: a commit landed, the suite is green, and the source in the
// tree matches the commit.
//
// Arms:
//
//   l3sf                L3SF's own dispatch
//   opencode           opencode, minimal protocol
//   opencode-protocol  opencode, L3SF's full protocol
//   opencode-a1        opencode, L3SF's own 24 KB prompt
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  AGENT_FILES,
  buildA1AgentPrompt,
  buildMinimalAgentPrompt,
  buildProtocolAgentPrompt,
  readL3sfImplementPrompt,
} from "./harness-ab-agents.ts";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

export interface HarnessOptions {
  /** The git repository holding the task. */
  readonly target: string;
  /** The arm under test. */
  readonly arm: string;
  /** The run indices to execute. */
  readonly runs: readonly number[];
  /** The commit the target is reset to before each run. */
  readonly base: string;
  /** The feature slug — the directory under `.scratch/` holding the task. */
  readonly feature: string;
  /** The model route, `host:port`. */
  readonly route: string;
  /** The L3SF engine under test — a checkout of the repository. */
  readonly engine: string;
  /** The command that runs the target's test suite. */
  readonly testCommand: readonly string[];
}

export interface RunOutcome {
  readonly arm: string;
  readonly run: number;
  readonly exitCode: number;
  readonly steps: number;
  readonly wallSeconds: number;
  readonly route: string;
  readonly engineCommit: string;
  /** `LANDED-GREEN`, `LANDED-RED`, `LANDED-DIRTY`, `NO-COMMIT`. */
  readonly landed: "LANDED-GREEN" | "LANDED-RED" | "LANDED-DIRTY" | "NO-COMMIT";
  /** The tests at the resulting tree: `green` or `RED`. */
  readonly tests: "green" | "RED";
  /** The engine's own verdict, for the L3SF arm. */
  readonly engineVerdict: string;
  /** The commit the run left at HEAD, if any. */
  readonly head: string;
}

function run(
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: Record<string, string | undefined> } = {},
): { status: number; stdout: string; stderr: string } {
  // `PWD` is set alongside `cwd` because `spawnSync` does not update it, and
  // a child that resolves its project root from `PWD` (opencode does) would
  // otherwise look in the CALLER's directory and find none of the target's
  // agents. A shell's `cd` updates `PWD`; a spawn with `cwd` does not.
  const env = { ...process.env, ...options.env };
  if (options.cwd !== undefined) {
    env["PWD"] = options.cwd;
  }
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function git(cwd: string, ...args: readonly string[]): string {
  return run("git", args, { cwd }).stdout.trim();
}

/**
 * The outcome of a run, on L3SF's own T11 criterion.
 *
 * The criterion is three things, and all three matter:
 *
 *   - a commit landed (HEAD moved off the seed);
 *   - the suite is green;
 *   - the SOURCE in the tree matches the commit.
 *
 * "The suite is green" alone does not require a commit, and a run that
 * edits the tree and never commits scores green under the loose measure.
 */
export function classifyOutcome(
  head: string,
  seed: string,
  tests: "green" | "RED",
  sourceMatchesHead: boolean,
): RunOutcome["landed"] {
  if (head === seed) return "NO-COMMIT";
  if (tests === "green" && sourceMatchesHead) return "LANDED-GREEN";
  if (tests === "green") return "LANDED-DIRTY";
  return "LANDED-RED";
}

/**
 * The provider configuration the opencode arms run against.
 *
 * The route is baked into the file so the arm measures the route that is
 * named, and the file is written fresh before every run so a stale
 * configuration cannot outlive a route change.
 */
export function buildProviderConfig(route: string): string {
  return JSON.stringify(
    {
      $schema: "https://opencode.ai/config.json",
      provider: {
        "lemonade-local": {
          name: "Lemonade (local)",
          npm: "@opencode/ai/providers/openai-compatible",
          options: {
            baseURL: `http://${route}/v1`,
            apiKey: "sk-dummy",
          },
          models: {
            "Ornith-1.5-35B-A3B-GGUF-Q4_K_M": {
              name: "Ornith 1.5 35B (local)",
              capabilities: { tools: true, input: ["text"], output: ["text"] },
              limit: { context: 131072, output: 16384 },
            },
          },
        },
      },
    },
    null,
    2,
  );
}

/** The task prompt every arm receives. */
export function buildTaskPrompt(feature: string): string {
  return `Implement FR-1: add(a, b) must return a + b. Write a failing test first, then fix src/calc.ts, then make the whole suite pass, then land ONE commit carrying the fix and the test. Use the tools; do not guess.`;
}

/**
 * Installs the opencode arm's agent and provider config into the target.
 *
 * The agent config lives in the TARGET rather than in the engine, because
 * the target is what the agent runs in. The reset between runs wipes it,
 * so it is written fresh every time.
 */
export function installOpencodeArm(
  target: string,
  arm: string,
  route: string,
  engineRoot: string,
): void {
  const agentDir = join(target, ".opencode", "agent");
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(target, ".opencode", "opencode.json"),
    buildProviderConfig(route),
    "utf8",
  );
  const l3sfPrompt = readL3sfImplementPrompt(engineRoot);
  const body =
    arm === "opencode-a1"
      ? buildA1AgentPrompt(l3sfPrompt)
      : arm === "opencode-protocol"
        ? buildProtocolAgentPrompt(l3sfPrompt)
        : buildMinimalAgentPrompt();
  const agent = AGENT_FILES[arm] ?? AGENT_FILES["opencode"]!;
  writeFileSync(join(agentDir, agent.file), body, "utf8");
  if (process.env["HARNESS_AB_DEBUG"]) {
    // eslint-disable-next-line no-console
    console.error(
      `[harness-ab] installed ${agent.file} (${body.length} bytes) into ${agentDir}`,
    );
  }
}

/** Resets the target to the base commit and returns the seed commit's SHA. */
export function resetTarget(target: string, base: string): string {
  run("git", ["checkout", "-q", "--", "."], { cwd: target });
  run("git", ["reset", "-q", "--hard", base], { cwd: target });
  run("git", ["clean", "-qfd", "-e", ".opencode"], { cwd: target });
  return git(target, "rev-parse", "HEAD");
}

function parseArgs(argv: readonly string[]): HarnessOptions {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === undefined || value === undefined) break;
    args.set(key.replace(/^--/, ""), value);
  }
  const target = args.get("target");
  const arm = args.get("arm");
  if (!target || !arm) {
    throw new Error(
      "usage: harness-ab.ts --target <path> --arm <l3sf|opencode|opencode-protocol|opencode-a1> [--runs 1,2,3] [--base <sha>] [--feature <slug>] [--route <host:port>] [--engine <path>]",
    );
  }
  return {
    target: resolve(target),
    arm,
    runs: (args.get("runs") ?? "1")
      .split(",")
      .map((r) => Number.parseInt(r.trim(), 10))
      .filter((r) => Number.isFinite(r)),
    base: args.get("base") ?? "HEAD",
    feature: args.get("feature") ?? "arm-b",
    route: args.get("route") ?? "lemonade:13305",
    engine: resolve(args.get("engine") ?? REPO_ROOT),
    testCommand: (args.get("test") ?? "npm test").split(" "),
  };
}

function scoreRun(
  options: HarnessOptions,
  seed: string,
): { landed: RunOutcome["landed"]; tests: "green" | "RED"; head: string } {
  const head = git(options.target, "rev-parse", "HEAD");
  const tests = run(options.testCommand[0] ?? "npm", options.testCommand.slice(1), {
    cwd: options.target,
  }).status === 0
    ? ("green" as const)
    : ("RED" as const);
  // The SOURCE in the tree must match the commit. The ticket under
  // `.scratch/` is expected to change — the role writes its audit row —
  // so it does not count.
  const sourceMatchesHead =
    run("git", ["diff", "--quiet", "HEAD", "--", "src", "tests", "package.json"], {
      cwd: options.target,
    }).status === 0;
  return {
    landed: classifyOutcome(head, seed, tests, sourceMatchesHead),
    tests,
    head,
  };
}

function runArm(options: HarnessOptions, runIndex: number): RunOutcome {
  const started = Date.now();
  const seed = resetTarget(options.target, options.base);

  if (options.arm === "l3sf") {
    const envFile = join(options.engine, ".env");
    const env: Record<string, string | undefined> = {};
    if (existsSync(envFile)) {
      for (const line of readFileSync(envFile, "utf8").split("\n")) {
        const match = /^\s*([A-Z0-9_]+)=(.*)$/.exec(line);
        if (match && !line.trimStart().startsWith("#")) {
          env[match[1]!] = match[2]!.trim();
        }
      }
    }
    env["L3SF_OPENAI_BASE_URL"] = `http://${options.route}/v1`;
    env["L3SF_TRACE_CARRIER"] = "1";
    const logPath = join(options.target, "..", `harness-ab-${options.arm}-${runIndex}.log`);
    const result = run(
      "npx",
      ["tsx", join(options.engine, "bin", "l3sf.ts"), "dispatch", "01", `--feature=${options.feature}`],
      { cwd: options.target, env },
    );
    writeFileSync(logPath, `${result.stdout}\n${result.stderr}`, "utf8");
    const verdict =
      /"transition_id":"([^"]+)"/.exec(result.stdout)?.[1] ??
      /"refusalCode":"([^"]+)"/.exec(result.stdout)?.[1] ??
      "NO-TRANSITION";
    // The carrier writes a per-step line and a `loop end steps=N` summary to
    // stderr under L3SF_TRACE_CARRIER (the native loop's `loop ended: steps=`
    // line retired with it, ticket /32).
    const steps =
      Number.parseInt(/loop end steps=(\d+)/.exec(result.stderr)?.[1] ?? "0", 10) ||
      0;
    const scored = scoreRun(options, seed);
    return {
      arm: options.arm,
      run: runIndex,
      exitCode: result.status,
      steps,
      wallSeconds: Math.round((Date.now() - started) / 1000),
      route: options.route,
      engineCommit: git(options.engine, "rev-parse", "--short", "HEAD"),
      landed: scored.landed,
      tests: scored.tests,
      engineVerdict: verdict,
      head: scored.head,
    };
  }

  installOpencodeArm(options.target, options.arm, options.route, options.engine);
  const logPath = join(options.target, "..", `harness-ab-${options.arm}-${runIndex}.json`);
  const result = run(
    "opencode",
    [
      "run",
      "--standalone",
      "--format",
      "json",
      "--agent",
      (AGENT_FILES[options.arm] ?? AGENT_FILES["opencode"]!).name,
      "--model",
      "lemonade-local/Ornith-1.5-35B-A3B-GGUF-Q4_K_M",
      "--auto",
      buildTaskPrompt(options.feature),
    ],
    { cwd: options.target, env: { OPENAI_API_KEY: "sk-dummy" } },
  );
  writeFileSync(logPath, `${result.stdout}\n${result.stderr}`, "utf8");
  const steps = (result.stdout.match(/"type":"step_start"/g) ?? []).length;
  const scored = scoreRun(options, seed);
  return {
    arm: options.arm,
    run: runIndex,
    exitCode: result.status,
    steps,
    wallSeconds: Math.round((Date.now() - started) / 1000),
    route: options.route,
    engineCommit: git(options.engine, "rev-parse", "--short", "HEAD"),
    landed: scored.landed,
    tests: scored.tests,
    engineVerdict: "NO-ENGINE",
    head: scored.head,
  };
}

/** The one line a run prints. Every field of it is a provenance field. */
export function formatOutcome(outcome: RunOutcome): string {
  return [
    `ARM=${outcome.arm}`,
    `RUN=${outcome.run}`,
    `RC=${outcome.exitCode}`,
    `STEPS=${outcome.steps}`,
    `WALL=${outcome.wallSeconds}s`,
    `ROUTE=${outcome.route}`,
    `ENGINE=${outcome.engineCommit}`,
    `LANDED=${outcome.landed}`,
    `TESTS=${outcome.tests}`,
    `ENGINE_VERDICT=${outcome.engineVerdict}`,
    `HEAD=${outcome.head.slice(0, 7)}`,
  ].join(" ");
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  for (const runIndex of options.runs) {
    const outcome = runArm(options, runIndex);
    // eslint-disable-next-line no-console
    console.log(formatOutcome(outcome));
  }
}

// No top-level await: this module is imported by the tests and by other
// tools, and a top-level await makes it un-importable from a CommonJS
// context.
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((err: unknown) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}
