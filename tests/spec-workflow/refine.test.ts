// `runRefine` direct tests (ticket 01). The MCP-bridge test
// (`tests/mcp/server.test.ts`) covers the JSON-RPC surface; this file
// covers the seam-level contract — happy path, missing-sections, research-
// disabled, workspace-escape, typed errors. The seam tests construct a
// `LocalWorkspace` rooted at a temp dir so we never touch a real
// worktree.
import { test } from "node:test";
import assert from "node:assert/strict";

import { normaliseAcceptanceCriteria } from "../../lib/spec-workflow/refine.ts";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  runRefine,
  MissingSectionsError,
  MissingIntentError,
  SPEC_ELEMENTS_REQUIRED,
} from "../../lib/spec-workflow/refine.ts";
import { SPEC_SECTION_HEADINGS } from "../../lib/refine-analysis.ts";
import { LocalWorkspace } from "../../lib/engine/seams/workspace/local.ts";
import type { Context7Client } from "../../lib/engine/seams/context7.ts";
import { parseChangelog } from "../../lib/refine-spec.ts";
import { UNRESOLVED_REMEDY } from "../../lib/resolved-dependencies.ts";
import { Context7NotFoundError } from "../../lib/engine/seams/context7.ts";
import { extractResolvedLibrariesFromSpec } from "../../lib/ticket-file.ts";
import { parseAcceptanceCriteriaFromSpec } from "../../lib/ticket-file.ts";
import { researchProvenanceFromSpec } from "../../lib/ticket-file.ts";
import { BraveSearchUnavailableError } from "../../lib/engine/seams/web-search.ts";
import type { BraveSearchClient } from "../../lib/engine/seams/web-search.ts";
import type { PolicyGate } from "../../lib/engine/seams/policy-gate.ts";

const HEADING_TO_BODY: Record<string, string> = {
  "Problem Statement": "We need to refine intents into durable specs off-engine.",
  "Proposed Solution": "A bridge tool that reads intent.md, lifts the 18 sections, runs research, and writes spec.md.",
  "Out of Scope": "Auth, billing, multi-tenant.",
  "User Stories": "As a developer, I want this.",
  "Functional Requirements": "- FR-1: reads intent.md\n- FR-2: writes spec.md",
  "Non-Functional Requirements": "- NFR-1: fast",
  "Testing Strategy": "Vitest.",
  "Testable Acceptance Criteria": "- AC-1: parses.",
  "Edge Cases": "- Empty intent → MissingIntentError.",
  "Error-Handling Requirements": "- Missing intent → typed error.",
  "External Dependencies": "- l3sf runtime",
  "Codebase Anchors": "- lib/refine-spec.ts\n- lib/mcp/server.ts",
  "Data and Migration Considerations": "None.",
  "Security and Privacy Considerations": "Bridge writes only to `.scratch/`.",
  "Observability Requirements": "Changelog entry per call.",
  "Rollback Considerations": "Refine is idempotent.",
  "Applicable ADRs": "- ADR-0018",
  "Open Questions": "None.",
};

const SAMPLE_INTENT = SPEC_ELEMENTS_REQUIRED
  .map((element) => {
    const heading = SPEC_SECTION_HEADINGS[element];
    return `## ${heading}\n\n${HEADING_TO_BODY[heading] ?? ""}`;
  })
  .join("\n");

interface FakeContext7 extends Context7Client {
  calls: Array<{ library: string; query?: string }>;
}
function makeFakeContext7(): FakeContext7 {
  return {
    calls: [],
    async query(library, query) {
      this.calls.push({ library, ...(query !== undefined ? { query } : {}) });
      return { context7_id: `/test/${library}`, version: "1.0.0", surface: "fake" };
    },
  };
}

interface FakeBrave extends BraveSearchClient {
  calls: Array<{ query: string; maxResults: number }>;
}
function makeFakeBrave(): FakeBrave {
  return {
    calls: [],
    async search(query, maxResults) {
      this.calls.push({ query, maxResults });
      return [{ title: "fake", url: "https://example.com", snippet: "snip" }];
    },
  };
}

function writeIntent(root: string, feature: string, content: string): void {
  const dir = join(root, ".scratch", feature);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "intent.md"), content, "utf8");
}

test("refine: happy path writes spec.md with all 18 sections + Research + Changelog", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "alpha", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runRefine({
      feature: "alpha",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    assert.equal(result.spec_path, ".scratch/alpha/spec.md");
    assert.match(result.spec_version, /^\d+\.\d+\.\d+$/);
    assert.equal(result.iter, "1");
    assert.equal(result.research.context7_queries, 1, "1 external_dependency bullet → 1 context7 query");
    assert.equal(result.research.context7_resolved, 1, "the lookup succeeded, so it is counted as resolved");
    assert.equal(result.research.codebase_anchors, 2);
    const specPath = join(tmp, ".scratch", "alpha", "spec.md");
    assert.ok(existsSync(specPath), "spec.md must be written to disk");
    const content = readFileSync(specPath, "utf8");
    assert.match(content, /^---\r?\n/);
    assert.match(content, /spec_version: "1\.0\.0"/);
    assert.match(content, /## Problem Statement/);
    assert.match(content, /## Testable Acceptance Criteria/);
    assert.match(content, /## Changelog/);
    assert.match(
      content,
      /context7=1 queries, context7_resolved=1, web_search=1 queries, anchors=2/,
    );
    assert.match(content, /\*\*Trigger:\*\* off-engine bridge \(iter 1\)/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: missing intent is a MissingIntentError", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    const workspace = new LocalWorkspace({ cwd: tmp });
    await assert.rejects(
      () =>
        runRefine({
          feature: "no-such-feature",
          workspace,
          context7Client: makeFakeContext7(),
          braveSearchClient: makeFakeBrave(),
          policyGate: { name: "allow-all", allow: () => true },
        }),
      (err: unknown) => err instanceof MissingIntentError && err.intentPath === ".scratch/no-such-feature/intent.md",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: missing sections are reported with the full list", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    // Intent with only 1 section → 17 missing.
    writeIntent(tmp, "thin", "## Problem Statement\n\nShort.\n");
    const workspace = new LocalWorkspace({ cwd: tmp });
    await assert.rejects(
      () =>
        runRefine({
          feature: "thin",
          workspace,
          context7Client: makeFakeContext7(),
          braveSearchClient: makeFakeBrave(),
          policyGate: { name: "allow-all", allow: () => true },
        }),
      (err: unknown) =>
        err instanceof MissingSectionsError && err.missing.length === 17 && err.missing.includes("open_questions"),
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: research-disabled policy gate skips web_search calls", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "no-web", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const brave = makeFakeBrave();
    const gate: PolicyGate = {
      name: "deny-web-search",
      allow: (op) => op.tool !== "web_search",
    };
    const result = await runRefine({
      feature: "no-web",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: brave,
      policyGate: gate,
    });
    assert.equal(result.research.web_searches, 0);
    assert.equal(brave.calls.length, 0, "no web_search calls when gate denies");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: brave search unavailable surfaces the typed error and writes no spec (Bug 06)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "brave-gap", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    // ADR-0028 §5: when the policy gate allows `web_search` but the seam
    // cannot authenticate (missing BRAVE_SEARCH_API_KEY), the bridge must
    // return the typed `BraveSearchUnavailable` error rather than silently
    // degrade to a context7-only provenance.
    const brave: BraveSearchClient = {
      async search() {
        throw new BraveSearchUnavailableError();
      },
    };
    await assert.rejects(
      () =>
        runRefine({
          feature: "brave-gap",
          workspace,
          context7Client: makeFakeContext7(),
          braveSearchClient: brave,
          policyGate: { name: "allow-all", allow: () => true },
        }),
      (err: unknown) => err instanceof BraveSearchUnavailableError,
    );
    assert.equal(
      existsSync(join(tmp, ".scratch", "brave-gap", "spec.md")),
      false,
      "spec.md must not be written when the brave seam is unavailable",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: workspace escape surfaces a typed WorkspaceEscapeError", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "escaped", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    // The Workspace's readFile refuses paths that escape the root; the
    // bridge re-throws the typed error so the MCP layer can map it.
    await assert.rejects(
      () =>
        runRefine({
          feature: "../escape",
          workspace,
          context7Client: makeFakeContext7(),
          braveSearchClient: makeFakeBrave(),
          policyGate: { name: "allow-all", allow: () => true },
        }),
      (err: unknown) => {
        // The bridge surfaces the workspace's own escape error verbatim
        // OR a MissingIntentError when the escape path doesn't resolve to
        // a readable file. Both are typed outcomes.
        const name = (err as { name?: string }).name;
        return name === "WorkspaceEscapeError" || name === "MissingIntentError";
      },
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: re-run on the same intent monotonically bumps versions", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "idem", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const params = {
      feature: "idem",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true } as PolicyGate,
    };
    const first = await runRefine(params);
    const second = await runRefine(params);
    assert.notEqual(first.spec_version, second.spec_version, "second refine must bump spec_version");
    assert.notEqual(first.iter, second.iter);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: normaliseAcceptanceCriteria converts `- ACn:` to `- [ ] ACn:` (Bug 02)", () => {
  const out = normaliseAcceptanceCriteria(
    "- AC1: given x, when y, then z\n" +
    "- AC2: another criterion\n" +
    "- AC3\n" +
    "Some prose without a marker.",
  );
  assert.match(out, /^- \[ \] AC1: given x, when y, then z$/m);
  assert.match(out, /^- \[ \] AC2: another criterion$/m);
  assert.match(out, /^- \[ \] AC3:$/m);
  assert.match(out, /^Some prose without a marker\.$/m);
});

test("refine: normaliseAcceptanceCriteria is idempotent on canonical form", () => {
  const canonical =
    "- [ ] AC1: x\n" +
    "- [x] AC2: y\n" +
    "- [dropped] AC3: z\n";
  assert.equal(normaliseAcceptanceCriteria(canonical), canonical);
});

// ADR-0031 § 1: the criteria section may hold one subsection per requirement,
// headed by the requirement's id. The bridge's refine carries those
// subsections into the durable spec unchanged in structure — it normalises
// the criteria lines inside a subsection, it does not flatten a subsection's
// criteria into the section body.
test("refine: normaliseAcceptanceCriteria preserves group headings verbatim", () => {
  const grouped =
    "### FR-1 — CLI add\n" +
    "\n" +
    "- AC1: creates a todo\n" +
    "- AC2: prints its id\n" +
    "\n" +
    "### FR-2 — CLI list\n" +
    "\n" +
    "- AC3: prints all todos\n";
  const out = normaliseAcceptanceCriteria(grouped);
  // The headings survive untouched.
  assert.match(out, /^### FR-1 — CLI add$/m);
  assert.match(out, /^### FR-2 — CLI list$/m);
  // The criteria inside each subsection are normalised in place.
  assert.match(out, /^- \[ \] AC1: creates a todo$/m);
  assert.match(out, /^- \[ \] AC2: prints its id$/m);
  assert.match(out, /^- \[ \] AC3: prints all todos$/m);
  // The subsection structure survives: AC1 sits under FR-1, AC3 under FR-2.
  const lines = out.split("\n");
  const fr1 = lines.findIndex((l) => l.startsWith("### FR-1"));
  const fr2 = lines.findIndex((l) => l.startsWith("### FR-2"));
  const ac1 = lines.findIndex((l) => l.includes("AC1:"));
  const ac3 = lines.findIndex((l) => l.includes("AC3:"));
  assert.ok(fr1 < ac1, "AC1 must stay under the FR-1 subsection");
  assert.ok(ac1 < fr2, "AC1 must not be flattened past the FR-2 subsection");
  assert.ok(fr2 < ac3, "AC3 must stay under the FR-2 subsection");
});

test("refine: a grouped intent produces a grouped spec", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-grouped-"));
  try {
    const groupedIntent = SPEC_ELEMENTS_REQUIRED
      .map((element) => {
        const heading = SPEC_SECTION_HEADINGS[element];
        const body =
          heading === "Testable Acceptance Criteria"
            ? "### FR-1 — CLI add\n\n- AC1: creates a todo.\n\n### FR-2 — CLI list\n\n- AC2: prints all todos."
            : HEADING_TO_BODY[heading] ?? "";
        return `## ${heading}\n\n${body}`;
      })
      .join("\n");
    writeIntent(tmp, "grouped", groupedIntent);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runRefine({
      feature: "grouped",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: { allow: () => false } as unknown as PolicyGate,
    });
    const spec = readFileSync(result.spec_path.replace(/^\.scratch\//, join(tmp, ".scratch", "/")), "utf8");
    // The two group headings survive into the durable spec.
    assert.match(spec, /^### FR-1 — CLI add$/m);
    assert.match(spec, /^### FR-2 — CLI list$/m);
    // The criteria inside each group are normalised, not flattened.
    assert.match(spec, /^- \[ \] AC1: creates a todo\.$/m);
    assert.match(spec, /^- \[ \] AC2: prints all todos\.$/m);
    // The group structure survives: AC1 sits under FR-1, AC2 under FR-2.
    const lines = spec.split("\n");
    const fr1 = lines.findIndex((l) => l.startsWith("### FR-1"));
    const fr2 = lines.findIndex((l) => l.startsWith("### FR-2"));
    const ac1 = lines.findIndex((l) => l.includes("AC1:"));
    const ac2 = lines.findIndex((l) => l.includes("AC2:"));
    assert.ok(fr1 < ac1, "AC1 must stay under the FR-1 subsection");
    assert.ok(ac1 < fr2, "AC1 must not be flattened past the FR-2 subsection");
    assert.ok(fr2 < ac2, "AC2 must stay under the FR-2 subsection");
    // The engine's own parser reads the bridge's output back as groups, so
    // the producer (T03) and the render (T02) can resolve the pointer.
    const parsed = parseAcceptanceCriteriaFromSpec(spec);
    assert.deepEqual(
      parsed.groups.map((g) => g.id),
      ["FR-1", "FR-2"],
      "the spec's groups must resolve to the two requirement ids",
    );
    assert.deepEqual(
      parsed.groups[0]?.active.map((c) => c.cleanText),
      ["AC1: creates a todo."],
      "FR-1 owns only its own criterion",
    );
    assert.deepEqual(
      parsed.groups[1]?.active.map((c) => c.cleanText),
      ["AC2: prints all todos."],
      "FR-2 owns only its own criterion",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: a criteria section with no subsections produces a spec with no subsections", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-flat-"));
  try {
    writeIntent(tmp, "flat", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runRefine({
      feature: "flat",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: { allow: () => false } as unknown as PolicyGate,
    });
    const spec = readFileSync(result.spec_path.replace(/^\.scratch\//, join(tmp, ".scratch", "/")), "utf8");
    // The criteria section carries the flat list and no `### ` subsection.
    assert.match(spec, /^- AC-1: parses\.$/m);
    const criteriaSection = spec.split(/^## Testable Acceptance Criteria$/m)[1]?.split(/^## /m)[0] ?? "";
    assert.ok(
      !/^### /m.test(criteriaSection),
      "a flat criteria section must not gain subsections",
    );
    // The engine's parser reads no groups out of a flat criteria section.
    assert.deepEqual(
      parseAcceptanceCriteriaFromSpec(spec).groups,
      [],
      "a flat criteria section must not resolve to any group",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// Changelog accumulation (ticket 02 / qa-e2e-l3sf G2). Three successive
// `runRefine` calls against the same `intent.md` must leave a `spec.md`
// whose `## Changelog` carries one entry per call, newest-first, with
// monotonically increasing `iter` and `spec_version`. Today the bridge
// overwrites the changelog on every write, so the final file carries
// only the most recent entry (qa-e2e-l3sf bug report 01).
test("refine: three calls accumulate one changelog entry per call (newest first)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "accum", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const params = {
      feature: "accum",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true } as PolicyGate,
    };
    const first = await runRefine(params);
    const second = await runRefine(params);
    const third = await runRefine(params);
    // The dispatch-reported versions must keep climbing across calls.
    assert.equal(first.spec_version, "1.0.0");
    assert.equal(first.iter, "1");
    assert.equal(second.spec_version, "1.0.1");
    assert.equal(second.iter, "2");
    assert.equal(third.spec_version, "1.0.2");
    assert.equal(third.iter, "3");

    const specPath = join(tmp, ".scratch", "accum", "spec.md");
    const content = readFileSync(specPath, "utf8");

    // Every call must leave a `### [version] date` heading in the changelog.
    const entryHeadings = content.match(/^###\s+\[([^\]]+)\]\s+(.+?)\s*$/gm) ?? [];
    const entryVersions = entryHeadings.map((h) => {
      const m = /^###\s+\[([^\]]+)\]/.exec(h);
      return m?.[1] ?? "";
    });
    assert.deepEqual(
      entryVersions,
      ["1.0.2", "1.0.1", "1.0.0"],
      "three entries, newest first by spec_version (strictly descending)",
    );

    // Every entry must carry an iter field that matches its spec_version's
    // round. The writer tags the dispatch actor + iter in the trigger
    // line; the accumulator must keep that tag on every entry.
    const triggerLines = content.match(/\*\*Trigger:\*\*\s*[^\n]+/g) ?? [];
    const iterValues = triggerLines
      .map((t) => /iter\s+(\d+)/.exec(t)?.[1] ?? "")
      .filter((s) => s.length > 0);
    assert.deepEqual(
      iterValues.sort((a, b) => Number(a) - Number(b)),
      ["1", "2", "3"],
      "one trigger tag per refine round, monotonic",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// Regression pin (ticket 02 AC). First-call scenario: no prior spec.md
// exists, so the result carries exactly one changelog entry (the new one).
// The writer must not throw or carry a stale read error.
test("refine: first call (no prior spec.md) writes exactly one changelog entry", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "first", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runRefine({
      feature: "first",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    assert.equal(result.spec_version, "1.0.0");
    assert.equal(result.iter, "1");
    const specPath = join(tmp, ".scratch", "first", "spec.md");
    const content = readFileSync(specPath, "utf8");
    const entryHeadings = content.match(/^###\s+\[([^\]]+)\]\s+(.+?)\s*$/gm) ?? [];
    assert.equal(
      entryHeadings.length,
      1,
      "first call writes exactly one changelog entry, not zero or many",
    );
    assert.match(content, /\*\*Trigger:\*\*\s+off-engine bridge \(iter 1\)/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
// Regression (QA 2026-10-16-full, bug 03): the re-refine changelog entry's
// `**Affected sections:**` must list only sections that changed. A section
// carried over verbatim is `lifted`; reporting it as affected makes every
// re-refine claim the whole 18-section spec changed.
test("refine: re-refine changelog lists only changed sections, not lifted ones", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-direct-"));
  try {
    writeIntent(tmp, "affected", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const params = {
      feature: "affected",
      workspace,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true } as PolicyGate,
    };
    await runRefine(params);
    await runRefine(params);
    const content = readFileSync(join(tmp, ".scratch", "affected", "spec.md"), "utf8");

    // The newest entry is the re-refine (iter 2). Isolate it.
    const newest = content.split("### [")[1] ?? "";
    const summary = /\*\*Summary:\*\*\s*Re-refined[^\n]*/.exec(newest)?.[0] ?? "";
    const refined = Number(/: (\d+) refined/.exec(summary)?.[1] ?? "-1");
    const lifted = Number(/(\d+) lifted/.exec(summary)?.[1] ?? "-1");
    const affectedLine = /\*\*Affected sections:\*\*\s*([^\n]*)/.exec(newest)?.[1] ?? "";
    const affected = affectedLine
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    assert.ok(refined >= 0 && lifted >= 0, `summary parse failed: ${summary}`);
    // Guard against a vacuous test: the scenario must actually exercise lifting.
    assert.ok(lifted > 0, `expected lifted>0 to exercise the filter; summary="${summary}"`);
    assert.equal(
      affected.length,
      refined,
      `affected list must equal the refined-count; affected="${affectedLine}" summary="${summary}"`,
    );
    // No appended/dropped sections in an unchanged re-run, so every section
    // is either refined (listed) or lifted (excluded).
    assert.equal(
      affected.length + lifted,
      18,
      `affected(${affected.length}) + lifted(${lifted}) must equal 18; affected="${affectedLine}" summary="${summary}"`,
    );
    // A pure-lifted run must omit the line entirely.
    if (lifted === 18) {
      assert.equal(affectedLine, "", "all-lifted entry must not list sections");
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// --- the research provenance's two counts (ticket
// `dependency-resolution-grounding/04`) ----------------------------------
//
// The counter incremented in both the success path and the failure path, so
// the stamp reported the same number whether every lookup had succeeded or
// every one had failed. A 2026-10-20 sweep report described three DNS
// failures as "live network" on the strength of exactly this stamp.

interface CountingContext7 extends Context7Client {
  calls: Array<{ library: string; query?: string }>;
}
function makeCountingContext7(failOn: (index: number) => boolean): CountingContext7 {
  return {
    calls: [],
    async query(library, query) {
      const index = this.calls.length;
      this.calls.push({ library, ...(query !== undefined ? { query } : {}) });
      if (failOn(index)) throw new Error("context7 lookup failed");
      return { context7_id: `/test/${library}`, version: "1.0.0", surface: "fake" };
    },
  };
}

// A two-dependency intent, so the counts can differ.
const TWO_DEP_INTENT = SAMPLE_INTENT.replace(
  "## External Dependencies\n\n- l3sf runtime",
  "## External Dependencies\n\n- l3sf runtime\n- zod",
);

test("refine: the provenance reports attempts and successes separately", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-counts-"));
  try {
    writeIntent(tmp, "beta", TWO_DEP_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const client = makeCountingContext7((index) => index === 1);
    const result = await runRefine({
      feature: "beta",
      workspace,
      context7Client: client,
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    assert.equal(result.research.context7_queries, 2, "both lookups were attempted");
    assert.equal(result.research.context7_resolved, 1, "one lookup succeeded");
    const content = readFileSync(join(tmp, ".scratch", "beta", "spec.md"), "utf8");
    assert.match(
      content,
      /context7=2 queries, context7_resolved=1, web_search=1 queries, anchors=2/,
      "the rendered stamp carries both counts",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: a phase where every lookup failed is a legitimate outcome, not an error", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-allfail-"));
  try {
    writeIntent(tmp, "gamma", TWO_DEP_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const result = await runRefine({
      feature: "gamma",
      workspace,
      context7Client: makeCountingContext7(() => true),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    assert.equal(result.research.context7_queries, 2);
    assert.equal(result.research.context7_resolved, 0, "no lookup resolved");
    const content = readFileSync(join(tmp, ".scratch", "gamma", "spec.md"), "utf8");
    assert.match(content, /context7=2 queries, context7_resolved=0,/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: the rendered stamp round-trips through the spec's parser", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-roundtrip-"));
  try {
    writeIntent(tmp, "delta", TWO_DEP_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    await runRefine({
      feature: "delta",
      workspace,
      context7Client: makeCountingContext7((index) => index === 0),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    const content = readFileSync(join(tmp, ".scratch", "delta", "spec.md"), "utf8");
    const parsed = parseChangelog(content);
    const research = parsed.entries[0]?.research;
    assert.ok(research != null, "the changelog entry carries the research provenance");
    assert.equal(research!.context7_queries, 2);
    assert.equal(research!.context7_resolved, 1, "the parser recovers the success count");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: a stamp written before the split parses with an unknown success count", async () => {
  // The pre-split form carried one number. It cannot say how many attempts
  // succeeded, so the parser reports unknown rather than guessing.
  const parsed = parseChangelog(
    "## Changelog\n\n### [1.0.0] 2026-10-14\n\n" +
      "**Summary:** lifted\n\n" +
      "**Research:** context7=3 queries, web_search=1 queries, anchors=2\n",
  );
  const research = parsed.entries[0]?.research;
  assert.ok(research != null, "the old form still parses");
  assert.equal(research!.context7_queries, 3);
  assert.equal(research!.context7_resolved, null, "the old form cannot say how many resolved");
});

test("refine: the ticket's Research line carries both counts", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-ticketline-"));
  try {
    writeIntent(tmp, "epsilon", TWO_DEP_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    await runRefine({
      feature: "epsilon",
      workspace,
      context7Client: makeCountingContext7((index) => index === 1),
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    const specContent = readFileSync(join(tmp, ".scratch", "epsilon", "spec.md"), "utf8");
    const provenance = researchProvenanceFromSpec(specContent);
    assert.ok(provenance !== null, "the spec yields a provenance string");
    assert.match(
      provenance!,
      /context7=2 queries, context7_resolved=1, web_search=1 queries, anchors=2/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// --- the durable dependency artifact (ticket
// `dependency-resolution-grounding/05`) ----------------------------------

test("refine: the spec's External Dependencies section carries the resolved artifact", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-artifact-"));
  try {
    writeIntent(tmp, "zeta", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const client: Context7Client = {
      async query() {
        return {
          context7_id: "/test/l3sf-runtime",
          version: "5.3.0",
          surface: "buildApp, startServer",
          source_url: "https://example.test/l3sf-runtime.md",
        };
      },
    };
    await runRefine({
      feature: "zeta",
      workspace,
      context7Client: client,
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    const content = readFileSync(join(tmp, ".scratch", "zeta", "spec.md"), "utf8");
    const section = content.slice(
      content.indexOf("## External Dependencies"),
      content.indexOf("## Codebase Anchors"),
    );
    assert.match(section, /l3sf runtime@5\.3\.0 \(\/test\/l3sf-runtime\)/);
    assert.match(section, /surface: buildApp, startServer/);
    assert.match(section, /source: https:\/\/example\.test\/l3sf-runtime\.md/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: a dependency the phase could not resolve is marked unresolved in the spec", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-unresolved-"));
  try {
    writeIntent(tmp, "eta", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const client: Context7Client = {
      async query() {
        throw new Context7NotFoundError("l3sf runtime");
      },
    };
    await runRefine({
      feature: "eta",
      workspace,
      context7Client: client,
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    const content = readFileSync(join(tmp, ".scratch", "eta", "spec.md"), "utf8");
    const section = content.slice(
      content.indexOf("## External Dependencies"),
      content.indexOf("## Codebase Anchors"),
    );
    assert.match(section, /- l3sf runtime - unresolved:/);
    assert.ok(
      section.includes(UNRESOLVED_REMEDY),
      "an unresolved dependency must name the implement role's remedy",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: the ticket preamble carries the same bindings the spec carries", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-preamble-"));
  try {
    writeIntent(tmp, "theta", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const client: Context7Client = {
      async query() {
        return {
          context7_id: "/test/l3sf-runtime",
          version: "5.3.0",
          surface: "buildApp",
          source_url: "https://example.test/l3sf-runtime.md",
        };
      },
    };
    await runRefine({
      feature: "theta",
      workspace,
      context7Client: client,
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    const specContent = readFileSync(join(tmp, ".scratch", "theta", "spec.md"), "utf8");
    const libraries = extractResolvedLibrariesFromSpec(specContent);
    assert.equal(libraries.length, 1);
    assert.equal(libraries[0]!.name, "l3sf runtime");
    assert.equal(libraries[0]!.version, "5.3.0");
    assert.equal(libraries[0]!.context7_id, "/test/l3sf-runtime");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: the lookup asks context7 for the dependency's rationale", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-query-"));
  try {
    writeIntent(tmp, "iota", SAMPLE_INTENT);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const client = makeCountingContext7(() => false);
    await runRefine({
      feature: "iota",
      workspace,
      context7Client: client,
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    // The intent's bullet is "- l3sf runtime" — a name with no rationale.
    // The lookup asks for the package name, and the query text falls back
    // to the name too.
    assert.equal(client.calls.length, 1);
    assert.equal(client.calls[0]!.library, "l3sf runtime");
    assert.equal(client.calls[0]!.query, undefined, "no rationale means no query text");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refine: a dependency with a rationale is looked up by that rationale", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-query2-"));
  try {
    const intent = SAMPLE_INTENT.replace(
      "## External Dependencies\n\n- l3sf runtime",
      "## External Dependencies\n\n- express: serve static assets",
    );
    writeIntent(tmp, "kappa", intent);
    const workspace = new LocalWorkspace({ cwd: tmp });
    const client = makeCountingContext7(() => false);
    await runRefine({
      feature: "kappa",
      workspace,
      context7Client: client,
      braveSearchClient: makeFakeBrave(),
      policyGate: { name: "allow-all", allow: () => true },
    });
    assert.equal(client.calls[0]!.library, "express", "the library argument is the package name");
    assert.equal(
      client.calls[0]!.query,
      "serve static assets",
      "the query text is the rationale, so the service ranks the surface the dependency is needed for",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
