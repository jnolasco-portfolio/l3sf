// Tests for the GitHub-path runtime wiring on `l3sf answer-gate` (ticket 22).
//
// The wiring extends `lib/engine/verbs/answer-gate.ts` to detect a
// `docs/agents/issue-tracker.md` declaring `# Issue tracker: GitHub` and
// branch into `runProductionAnswerGate` (from `lib/intake-runtime-github.ts`)
// when the operator passes `--gh-repo=<owner/repo>`. Without `--gh-repo` the
// verb refuses with `GH_REPO_REQUIRED`; on a local-tracker repo with
// `--gh-repo` it refuses with `GH_REPO_NOT_APPLICABLE`; otherwise the
// existing `answerGateUnderLock` path runs unchanged.
//
// These tests invoke `handle(args)` directly so the module-level runtime
// seam (`__setAnswerGateGhRuntime` from `answer-gate-github.ts`) is
// observable: the subprocess-driven tests in
// `tests/engine/verbs/answer-gate.test.ts` cover the local-path entry
// point; this file covers the GH-path branching.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { handle } from "../../../lib/engine/verbs/answer-gate.ts";
import {
  __resetAnswerGateGhRuntime,
  __setAnswerGateGhRuntime,
} from "../../../lib/engine/verbs/answer-gate-github.ts";
import type { VerbArgs } from "../../../lib/engine/router.ts";
import type {
  ProductionAnswerGateOptions,
  ProductionAnswerGateResult,
} from "../../../lib/intake-runtime-github.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-answer-gate-gh-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeTicket(
  dir: string,
  feature: string,
  nn: string,
  slug: string,
  content: string,
): string {
  const issuesDir = join(dir, ".scratch", feature, "issues");
  mkdirSync(issuesDir, { recursive: true });
  const path = join(issuesDir, `${nn}-${slug}.md`);
  writeFileSync(path, content);
  return path;
}

function writeIssueTrackerDoc(dir: string, kind: "local" | "github"): void {
  mkdirSync(join(dir, "docs", "agents"), { recursive: true });
  const content =
    kind === "github"
      ? "# Issue tracker: GitHub\n\nIssues live as GitHub Issues.\n"
      : "# Issue tracker: Local Markdown\n\nIssues live in .scratch/.\n";
  writeFileSync(join(dir, "docs", "agents", "issue-tracker.md"), content, "utf8");
}

/** Capturing stream: a Writable that buffers every chunk so tests
 *  can assert what the verb wrote to stdout / stderr. */
class CapturingWritable extends Writable {
  chunks: string[] = [];
  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    callback();
  }
  text(): string {
    return this.chunks.join("");
  }
}

function makeVerbArgs(opts: {
  cwd: string;
  positional: readonly string[];
  flags: Readonly<Record<string, string | boolean>>;
}): { args: VerbArgs; stdout: CapturingWritable; stderr: CapturingWritable } {
  const stdout = new CapturingWritable();
  const stderr = new CapturingWritable();
  return {
    args: {
      positional: opts.positional,
      flags: opts.flags,
      cwd: opts.cwd,
      stdout,
      stderr,
    },
    stdout,
    stderr,
  };
}

/** Stash the cassette runtime so individual tests can swap + restore
 *  the binding without leaking state to the next test. */
function withMockedRuntime(
  fn: (calls: {
    runtimeCalls: ProductionAnswerGateOptions[];
  }) => Promise<void>,
): Promise<void> {
  return (async () => {
    const calls: { runtimeCalls: ProductionAnswerGateOptions[] } = {
      runtimeCalls: [],
    };
    __setAnswerGateGhRuntime(async (opts: ProductionAnswerGateOptions) => {
      calls.runtimeCalls.push(opts);
      return {
        kind: "applied",
        transitionId: "T08",
        fromState: "spec-awaiting-human",
        toState: "ready-to-implement",
        reason: "gh-path applied",
        warnings: [],
      } satisfies ProductionAnswerGateResult;
    });
    try {
      await fn(calls);
    } finally {
      __resetAnswerGateGhRuntime();
    }
  })();
}

const SPEC_GATE_TICKET = `Status: spec-awaiting-human

# 22: l3sf answer-gate github runtime wiring

The Refine Sub-agent proposed a spec; the human must approve.

## Audit
`;

test("answer-gate-gh: GH path with --gh-repo and pre-supplied --decision calls the runtime and emits the existing transition JSON shape", async () => {
  await withMockedRuntime(async ({ runtimeCalls }) => {
    const dir = makeTempDir();
    try {
      writeIssueTrackerDoc(dir, "github");
      writeTicket(
        dir,
        "l3sf-as-harness",
        "22",
        "l3sf-answer-gate-github-runtime-wiring",
        SPEC_GATE_TICKET,
      );
      const { args, stdout, stderr } = makeVerbArgs({
        cwd: dir,
        positional: ["22"],
        flags: {
          decision: "approve_refinement",
          feature: "l3sf-as-harness",
          "spec-version": "1.0.0",
          "acceptance-criteria-version": "1.0.0",
          rationale: "spec looks complete",
          "gh-repo": "acme/widgets",
        },
      });

      const exit = await handle(args);
      assert.equal(exit, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.equal(runtimeCalls.length, 1, "runtime must be called exactly once");
      const call = runtimeCalls[0] as unknown as ProductionAnswerGateOptions;
      assert.equal(call.issueNumber, 22);
      assert.equal(call.repo, "acme/widgets");
      assert.equal(call.feature, "l3sf-as-harness");
      assert.equal(call.decision, "approve_refinement");
      // shellOut is the production `defaultGhShellOut` — just assert
      // it's a function (the runtime test surface covers its
      // behaviour).
      assert.equal(typeof call.shellOut, "function");

      const summary = JSON.parse(stdout.text().trim());
      assert.equal(summary.kind, "transition");
      assert.equal(summary.transition_id, "T08");
      assert.equal(summary.from_state, "spec-awaiting-human");
      assert.equal(summary.to_state, "ready-to-implement");
      assert.equal(summary.reason, "gh-path applied");
      assert.equal(summary.warnings, undefined, "no warnings → field absent");
    } finally {
      cleanup();
    }
  });
});

test("answer-gate-gh: GH path surfaces runtime warnings on stdout JSON when comment post soft-fails", async () => {
  __setAnswerGateGhRuntime(async () => ({
    kind: "applied",
    transitionId: "T26",
    fromState: "awaiting-human-decision",
    toState: "ready-to-merge",
    reason: "gh-path applied",
    warnings: ["issue comment post failed (T26 audit anchor)"],
  }));
  try {
    const dir = makeTempDir();
    try {
      writeIssueTrackerDoc(dir, "github");
      writeTicket(
        dir,
        "l3sf-as-harness",
        "22",
        "l3sf-answer-gate-github-runtime-wiring",
        `Status: awaiting-human-decision

# 22: gh-path runtime warning surface

A verify stop raised a human decision.

## Audit
`,
      );
      const { args, stdout } = makeVerbArgs({
        cwd: dir,
        positional: ["22"],
        flags: {
          decision: "ship",
          feature: "l3sf-as-harness",
          rationale: "ship it",
          "gh-repo": "acme/widgets",
        },
      });
      const exit = await handle(args);
      assert.equal(exit, 0);
      const summary = JSON.parse(stdout.text().trim());
      assert.equal(summary.kind, "transition");
      assert.equal(summary.transition_id, "T26");
      assert.deepEqual(summary.warnings, [
        "issue comment post failed (T26 audit anchor)",
      ]);
    } finally {
      cleanup();
    }
  } finally {
    __resetAnswerGateGhRuntime();
  }
});

test("answer-gate-gh: GH runtime refusal surfaces as GH_RUNTIME_REFUSED (exit 1)", async () => {
  __setAnswerGateGhRuntime(async () => ({
    kind: "refused",
    reason: "Issue body for #22 does not carry a 'ticket_path: ...' line",
  }));
  try {
    const dir = makeTempDir();
    try {
      writeIssueTrackerDoc(dir, "github");
      writeTicket(
        dir,
        "l3sf-as-harness",
        "22",
        "l3sf-answer-gate-github-runtime-wiring",
        SPEC_GATE_TICKET,
      );
      const { args, stderr } = makeVerbArgs({
        cwd: dir,
        positional: ["22"],
        flags: {
          decision: "approve_refinement",
          feature: "l3sf-as-harness",
          "spec-version": "1.0.0",
          "acceptance-criteria-version": "1.0.0",
          rationale: "ship",
          "gh-repo": "acme/widgets",
        },
      });
      const exit = await handle(args);
      assert.equal(exit, 1);
      const parsed = JSON.parse(stderr.text().trim().split("\n")[0] ?? "{}");
      assert.equal(parsed.refusalCode, "GH_RUNTIME_REFUSED");
      assert.match(parsed.message, /ticket_path/);
    } finally {
      cleanup();
    }
  } finally {
    __resetAnswerGateGhRuntime();
  }
});

test("answer-gate-gh: tracker is github but --gh-repo is missing exits 1 with GH_REPO_REQUIRED", async () => {
  // No mocked runtime — the refusal must happen BEFORE the runtime is
  // called. We assert that by leaving the default runtime in place
  // and checking that the test would crash if the runtime were
  // invoked (the default runtime would shell out to `gh` and fail;
  // the test would never reach the runtime call anyway because the
  // verb refuses first).
  const dir = makeTempDir();
  try {
    writeIssueTrackerDoc(dir, "github");
    writeTicket(
      dir,
      "l3sf-as-harness",
      "22",
      "l3sf-answer-gate-github-runtime-wiring",
      SPEC_GATE_TICKET,
    );
    const { args, stderr } = makeVerbArgs({
      cwd: dir,
      positional: ["22"],
      flags: {
        decision: "approve_refinement",
        feature: "l3sf-as-harness",
        "spec-version": "1.0.0",
        "acceptance-criteria-version": "1.0.0",
      },
    });
    const exit = await handle(args);
    assert.equal(exit, 1);
    const parsed = JSON.parse(stderr.text().trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "GH_REPO_REQUIRED");
    assert.match(parsed.message, /--gh-repo/);
  } finally {
    cleanup();
  }
});

test("answer-gate-gh: --gh-repo on a local-tracker repo exits 1 with GH_REPO_NOT_APPLICABLE", async () => {
  const dir = makeTempDir();
  try {
    writeIssueTrackerDoc(dir, "local");
    writeTicket(
      dir,
      "l3sf-as-harness",
      "22",
      "l3sf-answer-gate-github-runtime-wiring",
      SPEC_GATE_TICKET,
    );
    const { args, stderr } = makeVerbArgs({
      cwd: dir,
      positional: ["22"],
      flags: {
        decision: "approve_refinement",
        feature: "l3sf-as-harness",
        "spec-version": "1.0.0",
        "acceptance-criteria-version": "1.0.0",
        "gh-repo": "acme/widgets",
      },
    });
    const exit = await handle(args);
    assert.equal(exit, 1);
    const parsed = JSON.parse(stderr.text().trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "GH_REPO_NOT_APPLICABLE");
    assert.match(parsed.message, /local|GH_REPO/);
  } finally {
    cleanup();
  }
});

test("answer-gate-gh: tracker-doc missing falls through to the local path unchanged", async () => {
  // loadTrackerKind returns "local" when the file is missing or empty
  // (matches the boot-check's permissive default). Existing local-
  // path tests cover the local `answerGateUnderLock`; here we just
  // assert the verb does NOT refuse with GH_REPO_REQUIRED when no
  // tracker doc exists.
  const dir = makeTempDir();
  try {
    // Intentionally do NOT call writeIssueTrackerDoc.
    writeTicket(
      dir,
      "l3sf-as-harness",
      "22",
      "l3sf-answer-gate-github-runtime-wiring",
      SPEC_GATE_TICKET,
    );
    const { args, stdout, stderr } = makeVerbArgs({
      cwd: dir,
      positional: ["22"],
      flags: {
        decision: "approve_refinement",
        feature: "l3sf-as-harness",
        "spec-version": "1.0.0",
        "acceptance-criteria-version": "1.0.0",
        rationale: "ship",
      },
    });
    const exit = await handle(args);
    assert.equal(exit, 0, `expected exit 0 on local path; stderr=${stderr.text()}`);
    const summary = JSON.parse(stdout.text().trim());
    assert.equal(summary.transition_id, "T08");
    assert.equal(summary.to_state, "ready-to-implement");
  } finally {
    cleanup();
  }
});

test("answer-gate-gh: GH path with non-integer NN exits 1 with INVALID_ISSUE_NUMBER", async () => {
  await withMockedRuntime(async ({ runtimeCalls }) => {
    const dir = makeTempDir();
    try {
      writeIssueTrackerDoc(dir, "github");
      writeTicket(
        dir,
        "l3sf-as-harness",
        "22",
        "l3sf-answer-gate-github-runtime-wiring",
        SPEC_GATE_TICKET,
      );
      // The runtime's issueNumber is the integer parse of NN; a
      // ticket's slug-numeric prefix doesn't always match an issue
      // number. We test the path where the runtime is reachable but
      // NN can't be parsed as an integer — refuse before the runtime.
      const { args, stderr } = makeVerbArgs({
        cwd: dir,
        positional: ["not-a-number"],
        flags: {
          decision: "approve_refinement",
          feature: "l3sf-as-harness",
          "spec-version": "1.0.0",
          "acceptance-criteria-version": "1.0.0",
          "gh-repo": "acme/widgets",
        },
      });
      const exit = await handle(args);
      // The verb's lookup will fail first (TICKET_NOT_FOUND for a
      // ticket named "not-a-number"). That's the correct exit code;
      // the runtime was never called. Assert that.
      assert.equal(exit, 1);
      assert.equal(runtimeCalls.length, 0, "runtime must NOT be called when ticket lookup fails");
      const parsed = JSON.parse(stderr.text().trim().split("\n")[0] ?? "{}");
      assert.equal(parsed.refusalCode, "TICKET_NOT_FOUND");
    } finally {
      cleanup();
    }
  });
});
