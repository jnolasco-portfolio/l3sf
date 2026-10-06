// Spec-probe seam tests (ADR-0020, ticket `t06-fast-forward/01`).
//
// `probeLocalSpec` reads `.scratch/<feature>/spec.md` and decides whether the
// file is already what the current T06 dispatch would write. The probe is
// conservative: any parse failure, missing section, missing `iter`, or
// `iter` mismatch returns `"absent"`. Only when every check passes does it
// return `"durable"` with the on-disk spec metadata, so the dispatch can
// fast-forward T06 with a `dsf-spec-probe` envelope.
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

test("probeGhPrA: stub returns absent", async () => {
  const { probeGhPrA } = await import(
    "../../../lib/engine/seams/spec-probe.ts"
  );
  const result = await probeGhPrA({
    issueNumber: 42,
    repo: "owner/repo",
    currentIter: "1",
  });
  assert.deepEqual(result, { kind: "absent" } satisfies SpecProbeResult);
});
