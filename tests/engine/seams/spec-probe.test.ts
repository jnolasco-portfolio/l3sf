// Spec-probe seam tests (ADR-0020, ticket `t06-fast-forward/01`).
//
// `probeLocalSpec` reads `.scratch/<feature>/spec.md` and decides whether the
// file is already what the current T06 dispatch would write. The probe is
// conservative: any parse failure, missing section, missing `iter`, or
// `iter` mismatch returns `"absent"`. Only when every check passes does it
// return `"durable"` with the on-disk spec metadata, so the dispatch can
// fast-forward T06 with a `l3sf-spec-probe` envelope.
//
// The tests below write fixture spec.md files in a temp directory and assert
// the probe's verdict for every path. The seam is pure I/O — no dispatch
// state, no Sub-agent involvement.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  probeLocalSpec,
  probeGhPrA,
  type SpecProbeResult,
} from "../../../lib/engine/seams/spec-probe.ts";

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "spec-probe-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeSpec(dir: string, feature: string, content: string): Promise<string> {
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

function makeFullSpecContent(opts: { specVersion: string; acVersion: string; iter: string | null }): string {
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

test("probeLocalSpec: file missing returns absent", async () => {
  await withTempDir(async (dir) => {
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "1",
    });
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("probeLocalSpec: frontmatter missing returns absent", async () => {
  await withTempDir(async (dir) => {
    const body = ALL_HEADINGS
      .map((h) => `## ${h}\n\nPlaceholder.\n`)
      .join("\n");
    await writeSpec(
      dir,
      "demo",
      `# Demo\n\nNo frontmatter here.\n\n${body}`,
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "1",
    });
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("probeLocalSpec: spec_version missing returns absent", async () => {
  await withTempDir(async (dir) => {
    const body = ALL_HEADINGS
      .map((h) => `## ${h}\n\nPlaceholder.\n`)
      .join("\n");
    await writeSpec(
      dir,
      "demo",
      `---\nacceptance_criteria_version: "1.0.0"\niter: "1"\n---\n\n# Demo\n\n${body}`,
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "1",
    });
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("probeLocalSpec: acceptance_criteria_version missing returns absent", async () => {
  await withTempDir(async (dir) => {
    const body = ALL_HEADINGS
      .map((h) => `## ${h}\n\nPlaceholder.\n`)
      .join("\n");
    await writeSpec(
      dir,
      "demo",
      `---\nspec_version: "1.0.0"\niter: "1"\n---\n\n# Demo\n\n${body}`,
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "1",
    });
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("probeLocalSpec: iter missing returns absent (pre-iter backward compat)", async () => {
  await withTempDir(async (dir) => {
    await writeSpec(
      dir,
      "demo",
      makeFullSpecContent({ specVersion: "1.0.0", acVersion: "1.0.0", iter: null }),
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "1",
    });
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("probeLocalSpec: iter mismatch returns absent (stale round)", async () => {
  await withTempDir(async (dir) => {
    await writeSpec(
      dir,
      "demo",
      makeFullSpecContent({ specVersion: "1.0.0", acVersion: "1.0.0", iter: "1" }),
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "2",
    });
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("probeLocalSpec: a template section missing returns absent", async () => {
  await withTempDir(async (dir) => {
    const present = ALL_HEADINGS.filter((h) => h !== "Open Questions");
    const body = present
      .map((h) => `## ${h}\n\nPlaceholder.\n`)
      .join("\n");
    await writeSpec(
      dir,
      "demo",
      `---\nspec_version: "1.0.0"\nacceptance_criteria_version: "1.0.0"\niter: "1"\n---\n\n# Demo\n\n${body}`,
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "1",
    });
    assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  });
});

test("probeLocalSpec: durable spec returns metadata", async () => {
  await withTempDir(async (dir) => {
    await writeSpec(
      dir,
      "demo",
      makeFullSpecContent({ specVersion: "1.2.0", acVersion: "1.0.0", iter: "1" }),
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "1",
    });
    assert.equal(result.kind, "durable");
    if (result.kind !== "durable") return;
    assert.equal(result.spec_version, "1.2.0");
    assert.equal(result.acceptance_criteria_version, "1.0.0");
    assert.equal(result.iter, "1");
    assert.equal(result.spec_path, join(dir, ".scratch", "demo", "spec.md"));
    assert.equal(result.elements.length, 18);
    // Ticket 05: spec_content carries the raw bytes (mirror of probeGhPrA).
    assert.ok(
      result.spec_content.length > 0,
      "spec_content must be populated from the on-disk file",
    );
    assert.match(result.spec_content, /spec_version: "1.2.0"/);
    assert.match(result.spec_content, /iter: "1"/);
  });
});

test("probeLocalSpec: durable on round 2 (T09 re-dispatch)", async () => {
  await withTempDir(async (dir) => {
    await writeSpec(
      dir,
      "demo",
      makeFullSpecContent({ specVersion: "1.1.0", acVersion: "1.1.0", iter: "2" }),
    );
    const result = await probeLocalSpec({
      feature: "demo",
      cwd: dir,
      currentIter: "2",
    });
    assert.equal(result.kind, "durable");
    if (result.kind !== "durable") return;
    assert.equal(result.iter, "2");
  });
});

// probeGhPrA tests (ADR-0020, ticket `t06-fast-forward/02`).
//
// The seam's three `gh` CLI calls are replayed through a mock
// `shellOut` that records the commands and returns canned responses.
// The cassette pattern mirrors the local probe's `writeSpec` helper.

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
    if (r === undefined) throw new Error(`unexpected shellOut call #${i}: ${cmd}`);
    return { stdout: r };
  };
}

function makePrAListJson(prA: { number: number; headRefOid: string; url: string }): string {
  return JSON.stringify([prA]);
}

function makeGhApiContentJson(specContent: string): string {
  return JSON.stringify({
    content: Buffer.from(specContent, "utf8").toString("base64"),
    encoding: "base64",
  });
}

test("probeGhPrA: durable when PR-A's spec.md parses and iter matches", async () => {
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
      // gh pr view response (unused for parsing, but the call is made)
      JSON.stringify({ headRefOid: "abc123def456" }),
      makeGhApiContentJson(specContent),
    ],
    recorded,
  );

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });

  assert.equal(result.kind, "durable");
  if (result.kind !== "durable") return;
  assert.equal(result.spec_version, "1.2.0");
  assert.equal(result.acceptance_criteria_version, "1.0.0");
  assert.equal(result.iter, "1");
  assert.equal(result.spec_path, ".scratch/demo/spec.md");
  assert.equal(result.elements.length, 18);
  // Ticket 05: spec_content carries the decoded base64 bytes the probe
  // already read via `gh api repos/.../contents/...`. The fast-forward
  // branch in dispatch writes this to cwd/.scratch/<feature>/spec.md so
  // the post-render regenerateAcceptanceChecklist can read it.
  assert.ok(
    result.spec_content.length > 0,
    "spec_content must be populated from the decoded gh api payload",
  );
  assert.match(result.spec_content, /spec_version: "1.2.0"/);
  assert.match(result.spec_content, /iter: "1"/);
  // Ticket 05: GH-path audit anchor — the dispatch's buildGhProbeEnvelope
  // reads these to render the PR-A URL + head SHA in the envelope reason.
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

test("probeGhPrA: iter mismatch returns absent", async () => {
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

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "2", // mismatch
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  // All three calls still fire (we don't short-circuit on iter mismatch
  // before reading the file).
  assert.equal(recorded.length, 3);
});

test("probeGhPrA: empty PR list returns absent (no closing PR yet)", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut(["[]"], recorded);

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  // Only the list call fires; pr view and gh api are skipped.
  assert.equal(recorded.length, 1);
});

test("probeGhPrA: gh pr list throws returns absent (fail-soft)", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut(
    [new Error("gh: command not found")],
    recorded,
  );

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
  assert.equal(recorded.length, 1);
});

test("probeGhPrA: gh pr list returns malformed JSON returns absent", async () => {
  const recorded: string[] = [];
  const shellOut = makeShellOut(["not-json{{"], recorded);

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("probeGhPrA: gh api returns 404 (shellOut throws) returns absent", async () => {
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

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("probeGhPrA: gh api returns content with wrong encoding returns absent", async () => {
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

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("probeGhPrA: spec content with missing iter returns absent (pre-iter PR-A)", async () => {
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

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});

test("probeGhPrA: spec content missing a template section returns absent", async () => {
  // Build a spec with iter=1 and a complete frontmatter but drop the
  // "Rollback Considerations" heading so missingSpecElements flags it.
  const iterLine = `iter: "1"`;
  const partialHeadings = ALL_HEADINGS.filter(
    (h) => h !== "Rollback Considerations",
  );
  const body = partialHeadings
    .map((h) => `## ${h}\n\nPlaceholder.\n`)
    .join("\n");
  const specContent = [
    "---",
    `spec_version: "1.0.0"`,
    `acceptance_criteria_version: "1.0.0"`,
    iterLine,
    "---",
    "",
    "# Demo",
    "",
    "Intro.",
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

  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    feature: "demo",
    currentIter: "1",
    shellOut,
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});
