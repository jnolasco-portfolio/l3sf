// CLI-driven tests for `dsf dispatch <NN>` refine hydration (ticket 17). The
// refine worker delivers the spec either as a file it wrote (canonical
// `uri` + `content_sha256`) or — when the harness leaves it no usable write
// tool — as inline `content` in the envelope's `output_artifacts`. The
// `hydrateSpecArtifacts` step in `lib/engine/verbs/dispatch.ts` materializes
// the inline shape to `.scratch/<feature>/spec.md` and canonicalizes the
// artifact before the T06 decision runs. These tests drive the real
// `bin/dsf.ts` binary with the mock opencode replay driver and a canned refine
// envelope asserted:
//   1. inline content -> spec.md written at `.scratch/<feature>/spec.md` with
//      the exact content, dispatch applies T06 (exit 0), and the transition
//      event carries the canonical artifact id as evidence
//   2. inline content + a real `uri` -> the file lands at the claimed uri
//   3. canonical artifact (uri + sha only) -> accepted unchanged, no spec file
//      is written by the engine (the worker shipped no content)

import { test } from "node:test";
import assert from "node:assert/strict";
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
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { SPEC_ELEMENTS } from "../../../lib/refine-analysis.ts";

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin", "dsf.ts");
const DRIVER_PATH = join(PROJECT_ROOT, "tests", "engine", "replay-driver.mjs");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const FEATURE = "dsf-hydrate";
const TICKET_ID = `.scratch/${FEATURE}/issues/01-trailing-braces.md`;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-dispatch-hydrate-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runDsf(env: Record<string, string>, ...args: string[]): CliResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
    env: { ...process.env, ...env },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function seedTicket(dir: string): string {
  const issuesDir = join(dir, ".scratch", FEATURE, "issues");
  mkdirSync(issuesDir, { recursive: true });
  const body = `Status: ready-to-spec

# Trailing Braces in Arithmetic Spec

Investigate how the parser handles trailing closing braces in arithmetic
expressions and update the spec accordingly.

## Audit
`;
  const path = join(issuesDir, "01-trailing-braces.md");
  writeFileSync(path, body, "utf8");
  return path;
}

function writeCannedEnvelope(dir: string, envelope: object): string {
  const path = join(dir, "canned-envelope.json");
  writeFileSync(path, JSON.stringify(envelope));
  return path;
}

const SPEC_CONTENT = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.1.0"
---

# Trailing Braces in Arithmetic Spec

## Problem Statement

The parser silently mis-handles trailing closing braces in arithmetic.

## Out of Scope

Goals: a precise error. Non-Goals: new syntax.

## Solution

A malformed expression is rejected with a positioned diagnostic.

## Functional Requirements

FR-1: reject \`(\` + \`)\` imbalance with a message.

## Non-Functional Requirements

NFR-1: parse errors are deterministic.

## Testable Acceptance Criteria

AC-1: \`parse("((1+2))") \` throws.

## Edge Cases

EC-1: zero-deep wrapping.

## Error-Handling Requirements

EH-1: positioned error.

## Dependencies

None.

## Data and Migration Considerations

None.

## Security and Privacy Considerations

None (local parser).

## Observability Requirements

OBS-1: errors are logged.

## Rollback Considerations

Trivial.

## Applicable ADRs

None yet.

## Open Questions

None.
`;

function refineEnvelope(overrides: {
  output_artifacts?: unknown[];
  uri?: string;
  evidence_refs?: unknown[];
  /** Override the envelope's `proposed_state` so a test can drive a state the
   *  13-step procedure refuses (a rejection event), not just a transition. */
  proposed_state?: string;
}): object {
  return {
    operation_id: "op-refine-hydrate-1",
    ticket_id: TICKET_ID,
    agent: "dsf-refine",
    status: "succeeded",
    proposed_state: overrides.proposed_state ?? "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    reason: "specification written and covers every template element",
    output_artifacts:
      overrides.output_artifacts ?? [
        {
          artifact_id: "artifact-spec-inline",
          type: "specification",
          content: SPEC_CONTENT,
          uri: overrides.uri,
        },
      ],
    evidence_refs: overrides.evidence_refs ?? [
      { artifact_id: "artifact-spec-inline" },
    ],
    warnings: [],
    errors: [],
    created_at: "2026-09-20T12:00:00Z",
    kind: "refine",
    refine_analysis: {
      spec_path: `.scratch/${FEATURE}/spec.md`,
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.1.0",
      elements: [...SPEC_ELEMENTS],
    },
  };
}

function auditEvents(content: string): unknown[] {
  const section = content.split(/^##\s+Audit\s*$/m)[1] ?? "";
  return section
    .split(/\r?\n/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 0)
    .map((l: string) => JSON.parse(l));
}

test("dispatch: refine with inline spec content hydrates spec.md and applies T06", () => {
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    const envelopePath = writeCannedEnvelope(dir, refineEnvelope({}));

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `expected T06 applied; got ${result.status}\nstderr: ${result.stderr}`,
    );
    const summary = JSON.parse(result.stdout.trim()) as {
      kind: string;
      transition_id: string;
    };
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T06");

    const specPath = join(dir, ".scratch", FEATURE, "spec.md");
    assert.ok(existsSync(specPath), "hydrated spec.md must exist on disk");
    assert.equal(readFileSync(specPath, "utf8"), SPEC_CONTENT);

    const ticketPath = join(dir, ".scratch", FEATURE, "issues", "01-trailing-braces.md");
    const events = auditEvents(readFileSync(ticketPath, "utf8")) as Array<Record<string, unknown>>;
    const transition = events.find((e) => e.transition_id === "T06");
    assert.ok(transition, "a T06 transition event must be recorded");
    const evidence = transition?.evidence_refs as Array<{ artifact_id: string }> | undefined;
    assert.ok(
      evidence?.some((ref) => ref.artifact_id === "artifact-spec-inline"),
      "the transition must carry the canonicalized spec artifact as evidence",
    );
  } finally {
    cleanup();
  }
});

test("dispatch: refine honors a real artifact uri over the spec.md fallback", () => {
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    const uri = `.scratch/${FEATURE}/docs/spec.md`;
    const envelopePath = writeCannedEnvelope(
      dir,
      refineEnvelope({ uri }),
    );

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `expected T06 applied; stderr: ${result.stderr}`);
    const target = join(dir, ".scratch", FEATURE, "docs", "spec.md");
    assert.ok(existsSync(target), "the spec must land at the artifact's claimed uri");
    assert.equal(readFileSync(target, "utf8"), SPEC_CONTENT);
    assert.equal(existsSync(join(dir, ".scratch", FEATURE, "spec.md")), false);
  } finally {
    cleanup();
  }
});

test("dispatch: a canonical (uri + sha) refine artifact is accepted without hydration", () => {
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    const envelopePath = writeCannedEnvelope(
      dir,
      refineEnvelope({
        output_artifacts: [
          {
            artifact_id: "artifact-spec-canonical",
            type: "specification",
            uri: "file:///unreachable/artifact-spec-canonical",
            content_sha256: "a".repeat(64),
            created_at: "2026-09-20T12:00:00Z",
          },
        ],
        evidence_refs: [{ artifact_id: "artifact-spec-canonical" }],
      }),
    );

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `expected T06 applied; stderr: ${result.stderr}`);
    const summary = JSON.parse(result.stdout.trim()) as { transition_id: string };
    assert.equal(summary.transition_id, "T06");
    // The engine must not fabricate a spec file when the worker shipped no
    // inline content (the canonical artifact owns the file lifecycle).
    assert.equal(
      existsSync(join(dir, ".scratch", FEATURE, "spec.md")),
      false,
    );
  } finally {
    cleanup();
  }
});

// ADR-0014: when refine writes a spec.md (inline content hydrated to disk),
// the dispatch verb renders the body checklist from the spec's
// `## Testable Acceptance Criteria` section. The render runs in `replace`
// mode on the first T06, stripping the inline markers and producing a
// `- [ ]` checklist in the ticket body.
test("dispatch: T06 renders the body checklist from spec.md (replace mode)", () => {
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    const specWithMarkers = SPEC_CONTENT.replace(
      "## Testable Acceptance Criteria\n\nAC-1: `parse(\"((1+2))\") ` throws.",
      "## Testable Acceptance Criteria\n\n" +
        "- [ ] Given a parse call, when the input has trailing braces, then the parser rejects with a positioned diagnostic _(lifted)_\n" +
        "- [ ] Given a parse call, when the input is empty, then the parser returns cleanly _(refined)_",
    );
    const envelopePath = writeCannedEnvelope(
      dir,
      refineEnvelope({
        output_artifacts: [
          {
            artifact_id: "artifact-spec-with-acs",
            type: "specification",
            content: specWithMarkers,
          },
        ],
        evidence_refs: [{ artifact_id: "artifact-spec-with-acs" }],
      }),
    );

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `expected T06 applied; stderr: ${result.stderr}`);
    const ticketPath = join(dir, ".scratch", FEATURE, "issues", "01-trailing-braces.md");
    const ticketContent = readFileSync(ticketPath, "utf8");
    // The body checklist should now contain both ACs (markers stripped).
    assert.match(
      ticketContent,
      /- \[ \] Given a parse call, when the input has trailing braces, then the parser rejects with a positioned diagnostic/,
    );
    assert.match(
      ticketContent,
      /- \[ \] Given a parse call, when the input is empty, then the parser returns cleanly/,
    );
    // Markers must be stripped from the body checklist (they live in
    // spec.md, not the body).
    assert.doesNotMatch(ticketContent, /_\(lifted\)_/);
    assert.doesNotMatch(ticketContent, /_\(refined\)_/);
    // A `note` audit event for the render should be present in ## Audit.
    const events = auditEvents(ticketContent) as Array<Record<string, unknown>>;
    const renderEvent = events.find(
      (e) =>
        e.event_type === "note" &&
        typeof e.reason === "string" &&
        e.reason.startsWith("acceptance-criteria checklist"),
    );
    assert.ok(renderEvent, "a render note must be recorded in the audit log");
  } finally {
    cleanup();
  }
});

// Ticket 18 / spec-path-misplacement: when a Sub-agent's claimed `uri`
// resolves outside `<cwd>/.scratch/` (e.g. `<feature>/spec.md` after
// dropping the `.scratch/` prefix), the engine relocates the write to
// the canonical fallback instead of producing a stray.
test("dispatch: refine hydrates a stray uri outside .scratch to the canonical fallback", () => {
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    const strayUri = `${FEATURE}/spec.md`;
    const envelopePath = writeCannedEnvelope(
      dir,
      refineEnvelope({ uri: strayUri }),
    );

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `expected T06 applied; stderr: ${result.stderr}`);
    const fallback = join(dir, ".scratch", FEATURE, "spec.md");
    const stray = join(dir, FEATURE, "spec.md");
    assert.ok(existsSync(fallback), "spec must land at the canonical fallback");
    assert.equal(readFileSync(fallback, "utf8"), SPEC_CONTENT);
    assert.equal(
      existsSync(stray),
      false,
      "no stray spec.md may remain at <cwd>/<feature>/spec.md",
    );
  } finally {
    cleanup();
  }
});

// Ticket 09 Part 2 regression: both transition and rejection events share the
// same workspace-relative `ticket_id` form. The dispatch verb resolves the
// ticket to an absolute path for I/O but audit events must normalize to the
// workspace-relative form used by downstream consumers (`tick`, `drive`).
test("dispatch: both transition and rejection events share relative ticket_id form", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = seedTicket(dir);
    // Absolute path from the issue index.
    assert.ok(ticketPath.startsWith(dir), "seeded ticket must be under cwd");

    // First: drive a rejection while the ticket is still `ready-to-spec`. The
    // envelope proposes a state the 13-step procedure refuses (`wontfix` is not
    // a legal T06 target), so the dispatch verb appends a rejection event and
    // the ticket stays put. Order matters: T06 moves the ticket to
    // `spec-awaiting-human`, which is not dispatchable, so a rejection driven
    // afterwards would short-circuit before reaching the decision step.
    const rejectPath = writeCannedEnvelope(
      dir,
      refineEnvelope({ proposed_state: "wontfix" }),
    );
    const rejectResult = runDsf(
      { OPENCODE_BIN: DRIVER_PATH, DSF_REPLAY_ENVELOPE: rejectPath },
      "dispatch", "01", `--feature=${FEATURE}`, `--cwd=${dir}`,
    );
    // The reject path exits non-zero (refused); we only need its audit event.
    assert.notEqual(rejectResult.status, 0, "the refused dispatch must exit non-zero");

    // Second: drive a transition (bad envelope that still applies T06 via the
    // inline spec hydration path — the envelope itself is trivial, the point
    // is to capture the transition event's ticket_id).
    const transitionPath = writeCannedEnvelope(dir, refineEnvelope({}));
    const transResult = runDsf(
      { OPENCODE_BIN: DRIVER_PATH, DSF_REPLAY_ENVELOPE: transitionPath },
      "dispatch", "01", `--feature=${FEATURE}`, `--cwd=${dir}`,
    );
    assert.equal(transResult.status, 0, `transition should succeed; stderr: ${transResult.stderr}`);

    // Read both audit events from the ticket's ## Audit section.
    const content = readFileSync(ticketPath, "utf8");
    const auditMatch = /^##\s+Audit\s*$/m.exec(content);
    assert.ok(auditMatch !== null, "ticket must have an Audit section");
    const auditBlock = content.slice(auditMatch.index + auditMatch[0].length);
    const events = auditBlock
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { ticket_id: string; event_type: string });

    // We must have at least one transition and one rejection event now.
    const transitionEvents = events.filter((e) => e.event_type === "transition");
    const rejectionEvents = events.filter((e) => e.event_type === "rejection");
    assert.ok(
      transitionEvents.length > 0,
      `audit must contain the transition event; got: ${JSON.stringify(events.map((e) => e.event_type))}`,
    );
    assert.ok(
      rejectionEvents.length > 0,
      `audit must contain the rejection event; got: ${JSON.stringify(events.map((e) => e.event_type))}`,
    );

    // Both types must use the same workspace-relative form (no leading `/`).
    const allTicketIds = events.map((e) => e.ticket_id);
    assert.ok(
      allTicketIds.every((id) => !id.startsWith("/")),
      `all ticket_id values must be workspace-relative; got: ${JSON.stringify(allTicketIds)}`,
    );
    assert.ok(
      new Set(allTicketIds).size === 1,
      `all ticket_id values must be identical; got: ${JSON.stringify(allTicketIds)}`,
    );
  } finally {
    cleanup();
  }
});