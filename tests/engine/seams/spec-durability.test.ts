// Spec durability checker tests (ADR-0020, ticket `t06-fast-forward/01`).
//
// `validateSpec` is the pure durability invariant: given raw spec content
// and the dispatch's current iter, decide whether the spec is durable
// (fast-forward eligible) or absent (fall through to the Sub-agent).
// Two adapters wrap it: `DiskSpecChecker` reads from the local filesystem;
// `GitHubSpecChecker` reads PR-A via three `gh` CLI calls.
//
// The shared invariant is tested once in `validateSpec`. The adapter
// tests verify that each source correctly wraps the validator with its
// fetch logic and populates source-specific fields.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  validateSpec,
  DiskSpecChecker,
  GitHubSpecChecker,
  type SpecProbeResult,
  type GhShellOut,
} from "../../../lib/engine/seams/spec-durability.ts";

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "spec-durability-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeSpec(
  dir: string,
  feature: string,
  content: string,
): Promise<string> {
  const scratch = join(dir, ".scratch", feature);
  await mkdir(scratch, { recursive: true });
  const specPath = join(scratch, "spec.md");
  await writeFile(specPath, content, "utf8");
  return specPath;
}

const ALL_HEADINGS = [
  "Problem Statement",
  "Proposed Solution",
  "Out of Scope",
  "User Stories",
  "Functional Requirements",
  "Non-Functional Requirements",
  "Testing Strategy",
  "Testable Acceptance Criteria",
  "Edge Cases",
  "Error-Handling Requirements",
  "External Dependencies",
  "Codebase Anchors",
  "Data and Migration Considerations",
  "Security and Privacy Considerations",
  "Observability Requirements",
  "Rollback Considerations",
  "Applicable ADRs",
  "Open Questions",
];

function makeFullSpecContent(opts: {
  specVersion: string;
  acVersion: string;
  iter: string | null;
}): string {
  const iterLine = opts.iter === null ? "" : `iter: "${opts.iter}"\n`;
  const body = ALL_HEADINGS
    .map((h) => `## ${h}\n\nPlaceholder content for ${h}.\n`)
    .join("\n");
  return [
    "---",
    `spec_version: "${opts.specVersion}"`,
    `acceptance_criteria_version: "${opts.acVersion}"`,
    iterLine.trimEnd(),
    "---",
    "",
    "# Demo Spec",
    "",
    "Intro.",
    "",
    body,
  ].filter((l) => l.length > 0).join("\n");
}

// ─── validateSpec (pure invariant) ────────────────────────────────────────

test("validateSpec: empty string returns absent", () => {
  const result = validateSpec("", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("validateSpec: no frontmatter returns absent", () => {
  const result = validateSpec("# Hello\n\nNo frontmatter.", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("validateSpec: missing spec_version returns absent", () => {
  const content = `---\nacceptance_criteria_version: "1.0.0"\niter: "1"\n---\n\n# Demo`;
  const result = validateSpec(content, "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("validateSpec: missing acceptance_criteria_version returns absent", () => {
  const content = `---\nspec_version: "1.0.0"\niter: "1"\n---\n\n# Demo`;
  const result = validateSpec(content, "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("validateSpec: missing iter returns absent (pre-iter backward compat)", () => {
  const content = `---\nspec_version: "1.0.0"\nacceptance_criteria_version: "1.0.0"\n---\n\n# Demo`;
  const result = validateSpec(content, "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("validateSpec: iter mismatch returns absent", () => {
  const content = makeFullSpecContent({
    specVersion: "1.0.0",
    acVersion: "1.0.0",
    iter: "1",
  });
  const result = validateSpec(content, "2");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("validateSpec: missing template section returns absent", () => {
  const present = ALL_HEADINGS.filter((h) => h !== "Open Questions");
  const body = present
    .map((h) => `## ${h}\n\nPlaceholder.\n`)
    .join("\n");
  const content = [
    "---",
    'spec_version: "1.0.0"',
    'acceptance_criteria_version: "1.0.0"',
    'iter: "1"',
    "---",
    "",
    "# Demo",
    "",
    body,
  ].join("\n");
  const result = validateSpec(content, "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("validateSpec: durable spec returns metadata", () => {
  const content = makeFullSpecContent({
    specVersion: "1.2.0",
    acVersion: "1.0.0",
    iter: "1",
  });
  const result = validateSpec(content, "1");
  assert.equal(result.kind, "durable");
  if (result.kind !== "durable") return;
  assert.equal(result.spec_version, "1.2.0");
  assert.equal(result.acceptance_criteria_version, "1.0.0");
  assert.equal(result.iter, "1");
  assert.equal(result.elements.length, 18);
  assert.equal(result.spec_content, content);
});

test("validateSpec: durable on round 2", () => {
  const content = makeFullSpecContent({
    specVersion: "1.1.0",
    acVersion: "1.1.0",
    iter: "2",
  });
  const result = validateSpec(content, "2");
  assert.equal(result.kind, "durable");
  if (result.kind !== "durable") return;
  assert.equal(result.iter, "2");
});

// ─── DiskSpecChecker (adapter) ────────────────────────────────────────────

test("DiskSpecChecker: file missing returns absent", async () => {
  await withTempDir(async (dir) => {
    const checker = new DiskSpecChecker(dir);
    const result = await checker.check("demo", "1");
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("DiskSpecChecker: durable spec returns metadata with spec_path", async () => {
  await withTempDir(async (dir) => {
    const content = makeFullSpecContent({
      specVersion: "1.2.0",
      acVersion: "1.0.0",
      iter: "1",
    });
    const specPath = await writeSpec(dir, "demo", content);
    const checker = new DiskSpecChecker(dir);
    const result = await checker.check("demo", "1");
    assert.equal(result.kind, "durable");
    if (result.kind !== "durable") return;
    assert.equal(result.spec_path, specPath);
    assert.equal(result.spec_version, "1.2.0");
    assert.equal(result.iter, "1");
    assert.equal(result.elements.length, 18);
    assert.equal(result.spec_content, content);
    // GitHub-specific fields are undefined on local path.
    assert.equal(result.pr_url, undefined);
    assert.equal(result.head_sha, undefined);
  });
});

test("DiskSpecChecker: iter mismatch returns absent", async () => {
  await withTempDir(async (dir) => {
    const content = makeFullSpecContent({
      specVersion: "1.0.0",
      acVersion: "1.0.0",
      iter: "1",
    });
    await writeSpec(dir, "demo", content);
    const checker = new DiskSpecChecker(dir);
    const result = await checker.check("demo", "2");
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

// ─── GitHubSpecChecker (adapter) ──────────────────────────────────────────

type ShellOutFn = (cmd: string) => Promise<{ stdout: string }>;

function makeShellOut(
  responses: ReadonlyArray<string | Error>,
  recorded: string[],
): ShellOutFn {
  let i = 0;
  return async (cmd: string) => {
    recorded.push(cmd);
    const r = responses[i++];
    if (r instanceof Error) throw r;
    if (r === undefined)
      throw new Error(`unexpected shellOut call #${i}: ${cmd}`);
    return { stdout: r };
  };
}

function makePrAListJson(prA: {
  number: number;
  headRefOid: string;
  url: string;
}): string {
  return JSON.stringify([prA]);
}

function makeGhApiContentJson(specContent: string): string {
  return JSON.stringify({
    content: Buffer.from(specContent, "utf8").toString("base64"),
    encoding: "base64",
  });
}

test("GitHubSpecChecker: durable when PR-A's spec.md parses and iter matches", async () => {
  const specContent = makeFullSpecContent({
    specVersion: "1.2.0",
    acVersion: "1.0.0",
    iter: "1",
  });
  const recorded: string[] = [];
  const shellOut = makeShellOut(
    [
      makePrAListJson({
        number: 17,
        headRefOid: "abc123def456",
        url: "https://github.com/owner/repo/pull/17",
      }),
      JSON.stringify({ headRefOid: "abc123def456" }),
      makeGhApiContentJson(specContent),
    ],
    recorded,
  );

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");

  assert.equal(result.kind, "durable");
  if (result.kind !== "durable") return;
  assert.equal(result.spec_version, "1.2.0");
  assert.equal(result.acceptance_criteria_version, "1.0.0");
  assert.equal(result.iter, "1");
  assert.equal(result.spec_path, ".scratch/demo/spec.md");
  assert.equal(result.elements.length, 18);
  assert.equal(result.spec_content, specContent);
  assert.equal(result.pr_url, "https://github.com/owner/repo/pull/17");
  assert.equal(result.head_sha, "abc123def456");
  // Three calls in order: pr list, pr view, gh api.
  assert.equal(recorded.length, 3);
  assert.match(recorded[0]!, /gh pr list --repo owner\/repo --search "issue:42 in:title"/);
  assert.match(recorded[1]!, /gh pr view 17 --repo owner\/repo --json headRefOid/);
  assert.match(
    recorded[2]!,
    /gh api repos\/owner\/repo\/contents\/.scratch\/demo\/spec\.md\?ref=abc123def456/,
  );
});

test("GitHubSpecChecker: iter mismatch returns absent", async () => {
  const specContent = makeFullSpecContent({
    specVersion: "1.0.0",
    acVersion: "1.0.0",
    iter: "1",
  });
  const recorded: string[] = [];
  const shellOut = makeShellOut(
    [
      makePrAListJson({
        number: 17,
        headRefOid: "abc123def456",
        url: "https://github.com/owner/repo/pull/17",
      }),
      JSON.stringify({ headRefOid: "abc123def456" }),
      makeGhApiContentJson(specContent),
    ],
    recorded,
  );

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "2"); // mismatch
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  // All three calls still fire.
  assert.equal(recorded.length, 3);
});

test("GitHubSpecChecker: empty PR list returns absent", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut(["[]"], recorded);

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  // Only the list call fires; pr view and gh api are skipped.
  assert.equal(recorded.length, 1);
});

test("GitHubSpecChecker: gh pr list throws returns absent", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut([new Error("gh: command not found")], recorded);

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  assert.equal(recorded.length, 1);
});

test("GitHubSpecChecker: gh pr list returns malformed JSON returns absent", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut(["not-json{{"], recorded);

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("GitHubSpecChecker: gh api returns 404 returns absent", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut(
    [
      makePrAListJson({
        number: 17,
        headRefOid: "abc123def456",
        url: "https://github.com/owner/repo/pull/17",
      }),
      JSON.stringify({ headRefOid: "abc123def456" }),
      new Error("gh: HTTP 404 Not Found"),
    ],
    recorded,
  );

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("GitHubSpecChecker: gh api returns wrong encoding returns absent", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut(
    [
      makePrAListJson({
        number: 17,
        headRefOid: "abc123def456",
        url: "https://github.com/owner/repo/pull/17",
      }),
      JSON.stringify({ headRefOid: "abc123def456" }),
      JSON.stringify({ content: "abc", encoding: "utf-8" }),
    ],
    recorded,
  );

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("GitHubSpecChecker: spec content with missing iter returns absent", async () => {
  const specContent = makeFullSpecContent({
    specVersion: "1.0.0",
    acVersion: "1.0.0",
    iter: null,
  });
  const recorded: string[] = [];
  const shellOut = makeShellOut(
    [
      makePrAListJson({
        number: 17,
        headRefOid: "abc123def456",
        url: "https://github.com/owner/repo/pull/17",
      }),
      JSON.stringify({ headRefOid: "abc123def456" }),
      makeGhApiContentJson(specContent),
    ],
    recorded,
  );

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("GitHubSpecChecker: spec content missing a template section returns absent", async () => {
  const iterLine = `iter: "1"`;
  const partialHeadings = ALL_HEADINGS.filter(
    (h) => h !== "Rollback Considerations",
  );
  const body = partialHeadings
    .map((h) => `## ${h}\n\nPlaceholder.\n`)
    .join("\n");
  const specContent = [
    "---",
    'spec_version: "1.0.0"',
    'acceptance_criteria_version: "1.0.0"',
    iterLine,
    "---",
    "",
    "# Demo",
    "",
    body,
  ].join("\n");

  const recorded: string[] = [];
  const shellOut = makeShellOut(
    [
      makePrAListJson({
        number: 17,
        headRefOid: "abc123def456",
        url: "https://github.com/owner/repo/pull/17",
      }),
      JSON.stringify({ headRefOid: "abc123def456" }),
      makeGhApiContentJson(specContent),
    ],
    recorded,
  );

  const checker = new GitHubSpecChecker("owner/repo", 42, shellOut);
  const result = await checker.check("demo", "1");
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});
