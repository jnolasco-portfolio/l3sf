// CLI-driven tests for `l3sf dispatch <NN>` refine hydration (ticket 17). The
// refine worker delivers the spec either as a file it wrote (canonical
// `uri` + `content_sha256`) or — when the harness leaves it no usable write
// tool — as inline `content` in the envelope's `output_artifacts`. The
// `hydrateSpecArtifacts` step in `lib/engine/verbs/dispatch.ts` materializes
// the inline shape to `.scratch/<feature>/spec.md` and canonicalizes the
// artifact before the T06 decision runs. These tests drive the real
// `bin/l3sf.ts` binary with the mock opencode replay driver and a canned refine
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
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");
const DRIVER_PATH = join(PROJECT_ROOT, "tests", "engine", "replay-driver.mjs");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const FEATURE = "l3sf-hydrate";
const TICKET_ID = `.scratch/${FEATURE}/issues/01-trailing-braces.md`;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-dispatch-hydrate-"));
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

function runL3sf(env: Record<string, string>, ...args: string[]): CliResult {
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

## User Stories

US-1: as a caller, I want a positioned error so I can fix the expression.

## Proposed Solution

A malformed expression is rejected with a positioned diagnostic.

## Functional Requirements

FR-1: reject \`(\` + \`)\` imbalance with a message.

## Non-Functional Requirements

NFR-1: parse errors are deterministic.

## Testing Strategy

Unit tests in the parser's test file, one case per imbalance shape.

## Testable Acceptance Criteria

AC-1: \`parse("((1+2))") \` throws.

## Edge Cases

EC-1: zero-deep wrapping.

## Error-Handling Requirements

EH-1: positioned error.

## External Dependencies

None.

## Codebase Anchors

\`lib/parser.ts\` (the entry point), \`tests/parser.test.ts\`.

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
  /** Replace the inline `specification` artifact's payload. Used to make the
   *  file on disk disagree with `refine_analysis` (QA r3, Bug 04). */
  specContent?: string;
  /** Merge overrides into `refine_analysis` (e.g. a version the file does not
   *  carry). Merged last, so a caller can contradict the file on purpose. */
  refine_analysis?: Record<string, unknown>;
}): object {
  return {
    operation_id: "op-refine-hydrate-1",
    ticket_id: TICKET_ID,
    agent: "l3sf-refine",
    status: "succeeded",
    proposed_state: overrides.proposed_state ?? "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    reason: "specification written and covers every template element",
    output_artifacts:
      overrides.output_artifacts ?? [
        {
          artifact_id: "artifact-spec-inline",
          type: "specification",
          content: overrides.specContent ?? SPEC_CONTENT,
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
      ...overrides.refine_analysis,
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

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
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

test("dispatch: a specification artifact that names a written file is hashed by the engine", async () => {
  // The refine role's tool surface has no shell and no hash tool, so it
  // CANNOT produce a `content_sha256` — the prompt's example asked for one
  // anyway, and the role's honest answer was to omit the artifact, which
  // the T06 guard refused with "transition T06 requires an output
  // artifact of type [specification] but none was produced" (qa corridor,
  // 2026-10-22).
  //
  // So the role names the file it wrote and leaves the hash to the engine,
  // which hashes the file on disk. The worker's file stays authoritative:
  // nothing is transcribed, so nothing can be garbled.
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    // The worker wrote the spec itself.
    const specPath = join(dir, ".scratch", FEATURE, "spec.md");
    mkdirSync(join(dir, ".scratch", FEATURE), { recursive: true });
    writeFileSync(specPath, SPEC_CONTENT, "utf8");
    // The envelope names the file and carries no hash.
    const envelopePath = writeCannedEnvelope(
      dir,
      refineEnvelope({
        output_artifacts: [
          {
            artifact_id: "artifact-spec-written",
            type: "specification",
            uri: `.scratch/${FEATURE}/spec.md`,
          },
        ],
        evidence_refs: [{ artifact_id: "artifact-spec-written" }],
      }),
    );

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `expected T06 applied; stderr: ${result.stderr}`);
    const summary = JSON.parse(result.stdout.trim()) as { transition_id: string };
    assert.equal(summary.transition_id, "T06");
    // The worker's file is untouched: the engine did not transcribe over it.
    assert.equal(readFileSync(specPath, "utf8"), SPEC_CONTENT);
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

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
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

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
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

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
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

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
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
    const rejectResult = runL3sf(
      { OPENCODE_BIN: DRIVER_PATH, L3SF_REPLAY_ENVELOPE: rejectPath },
      "dispatch", "01", `--feature=${FEATURE}`, `--cwd=${dir}`,
    );
    // The reject path exits non-zero (refused); we only need its audit event.
    assert.notEqual(rejectResult.status, 0, "the refused dispatch must exit non-zero");

    // Second: drive a transition (bad envelope that still applies T06 via the
    // inline spec hydration path — the envelope itself is trivial, the point
    // is to capture the transition event's ticket_id).
    const transitionPath = writeCannedEnvelope(dir, refineEnvelope({}));
    const transResult = runL3sf(
      { OPENCODE_BIN: DRIVER_PATH, L3SF_REPLAY_ENVELOPE: transitionPath },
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

test("dispatch: event_ids are unique across multiple dispatches on the same ticket", () => {
  // QA r3 Bug 06 part (a): `makeEventIdGenerator()` was a per-call closure
  // starting at 0, so every `l3sf dispatch` process restarted at
  // `evt-dispatch-0001` and collided with prior runs. Production now seeds
  // the counter from the ticket's existing audit log.
  const dir = makeTempDir();
  try {
    const ticketPath = seedTicket(dir);
    assert.ok(ticketPath.startsWith(dir), "seeded ticket must be under cwd");

    // Three dispatches, each refused (the envelope proposes `wontfix`, which
    // is not a legal T06 target from `ready-to-spec`). Each run appends one
    // rejection event with a fresh `event_id`; the second and third must
    // not collide with the first or each other. Keeping the ticket at
    // `ready-to-spec` throughout lets the dispatch verb reach the
    // decision step on every run.
    for (let i = 0; i < 3; i += 1) {
      const envelopePath = writeCannedEnvelope(
        dir,
        refineEnvelope({ proposed_state: "wontfix" }),
      );
      const result = runL3sf(
        { OPENCODE_BIN: DRIVER_PATH, L3SF_REPLAY_ENVELOPE: envelopePath },
        "dispatch", "01", `--feature=${FEATURE}`, `--cwd=${dir}`,
      );
      assert.notEqual(result.status, 0, `dispatch ${i} should refuse`);
    }

    const content = readFileSync(ticketPath, "utf8");
    const auditMatch = /^##\s+Audit\s*$/m.exec(content);
    assert.ok(auditMatch !== null, "ticket must have an Audit section");
    const events = content
      .slice(auditMatch.index + auditMatch[0].length)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { event_id: string; event_type: string });

    assert.equal(
      events.length,
      3,
      `expected three audit events; got: ${JSON.stringify(events.map((e) => `${e.event_type}:${e.event_id}`))}`,
    );
    const unique = new Set(events.map((e) => e.event_id));
    assert.equal(
      unique.size,
      events.length,
      `event_ids must be unique; got: ${JSON.stringify(events.map((e) => e.event_id))}`,
    );
  } finally {
    cleanup();
  }
});

test("dispatch: audit events are non-decreasing by timestamp", () => {
  // QA r3 Bug 06 part (c): T06 render notes were appended to
  // `augmentedTicket.auditEvents` BEFORE `decide()` appended the transition
  // event, so the on-disk log was sorted by file-write order, not by
  // timestamp. Note events now follow the decision event at write time.
  const dir = makeTempDir();
  try {
    const ticketPath = seedTicket(dir);
    assert.ok(ticketPath.startsWith(dir), "seeded ticket must be under cwd");

    // Drive a transition (the T06 inline spec hydration path renders the
    // AC checklist note) so the log contains both a note and a transition
    // event with strict timestamp ordering.
    const envelopePath = writeCannedEnvelope(dir, refineEnvelope({}));
    const result = runL3sf(
      { OPENCODE_BIN: DRIVER_PATH, L3SF_REPLAY_ENVELOPE: envelopePath },
      "dispatch", "01", `--feature=${FEATURE}`, `--cwd=${dir}`,
    );
    assert.equal(result.status, 0, `transition should succeed; stderr: ${result.stderr}`);

    const content = readFileSync(ticketPath, "utf8");
    const auditMatch = /^##\s+Audit\s*$/m.exec(content);
    assert.ok(auditMatch !== null, "ticket must have an Audit section");
    const events = content
      .slice(auditMatch.index + auditMatch[0].length)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map(
        (l) => JSON.parse(l) as { event_type: string; timestamp: string },
      );

    // The transition event must appear before any note events in the log so
    // its earlier timestamp is preserved by file order.
    const transitionIndex = events.findIndex(
      (e) => e.event_type === "transition",
    );
    const noteIndices = events
      .map((e, i) => (e.event_type === "note" ? i : -1))
      .filter((i) => i !== -1);
    assert.ok(transitionIndex >= 0, "expected at least one transition event");
    for (const i of noteIndices) {
      assert.ok(
        i > transitionIndex,
        `note event at index ${i} must follow the transition event at index ${transitionIndex}; got events: ${JSON.stringify(events.map((e) => e.event_type))}`,
      );
    }

    // And the timestamps themselves are non-decreasing in file order.
    for (let i = 1; i < events.length; i += 1) {
      const prev = events[i - 1];
      const cur = events[i];
      if (prev !== undefined && cur !== undefined) {
        assert.ok(
          prev.timestamp <= cur.timestamp,
          `audit events must be non-decreasing by timestamp; event ${i - 1} (${prev.timestamp}) > event ${i} (${cur.timestamp})`,
        );
      }
    }
  } finally {
    cleanup();
  }
});
// The T06 gate must be backed by the file, not only by the envelope's claim.
// `decideTransition` is a pure function with no filesystem access, so the
// file-side check the Refine prompt promises (`l3sf-refine.md`: "The Orchestrator
// reads the file you claim and checks `specMetadataMatches` before dispatching")
// lives in the dispatch verb. These three tests are the QA r3 Bug 04 regression:
// a run that claims every version and section while the file says otherwise must
// not reach `spec-awaiting-human`.
test("dispatch: T06 is refused when the spec file is missing sections the envelope claims", () => {
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    // Frontmatter agrees with the claim; the body is a single section while
    // `refine_analysis.elements` claims all 18. This is the r3 shape: the
    // claim passed, the file did not support it.
    const thinSpec = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.1.0"
---

# Trailing Braces in Arithmetic Spec

## Problem Statement

The parser silently mis-handles trailing closing braces in arithmetic.
`;
    const envelopePath = writeCannedEnvelope(
      dir,
      refineEnvelope({ specContent: thinSpec }),
    );

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1, "a spec that contradicts its claim must refuse T06");
    const refusal = JSON.parse(result.stderr.trim()) as {
      kind: string;
      refusalCode: string;
      message: string;
    };
    assert.equal(refusal.kind, "refused");
    assert.equal(refusal.refusalCode, "SPEC_METADATA_MISMATCH");
    assert.match(
      refusal.message,
      /missing required sections/,
      "the reason must name the missing sections",
    );

    // The ticket must not have advanced, and the refusal must be auditable.
    const ticketPath = join(dir, ".scratch", FEATURE, "issues", "01-trailing-braces.md");
    const content = readFileSync(ticketPath, "utf8");
    assert.match(content, /^Status: ready-to-spec$/m, "status must be unchanged");
    const events = auditEvents(content) as Array<Record<string, unknown>>;
    const rejection = events.find((e) => e.event_type === "rejection");
    assert.ok(rejection, "the refusal must be recorded in ## Audit");
    assert.equal(rejection?.transition_id, "T06");
  } finally {
    cleanup();
  }
});

test("dispatch: T06 is refused when the spec file's versions differ from the claim", () => {
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    const envelopePath = writeCannedEnvelope(
      dir,
      // The file carries 1.0.0/1.1.0; the envelope claims 2.0.0/2.1.0.
      refineEnvelope({
        refine_analysis: {
          spec_version: "2.0.0",
          acceptance_criteria_version: "2.1.0",
        },
      }),
    );

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1, "a version mismatch must refuse T06");
    const refusal = JSON.parse(result.stderr.trim()) as {
      refusalCode: string;
      message: string;
    };
    assert.equal(refusal.refusalCode, "SPEC_METADATA_MISMATCH");
    assert.match(refusal.message, /spec_version: envelope claims "2\.0\.0"/);
  } finally {
    cleanup();
  }
});

test("dispatch: a refine refusal (needs-info) is not blocked by the spec-claim check", () => {
  // T07 writes no spec, but the flat arm schema still requires
  // `refine_analysis`. The spec-claim check must be scoped to the
  // spec-producing outcome, or it would refuse a legitimate refusal.
  // (The absent-file branch itself is unit-tested on `verifySpecClaim`:
  // the emit node writes a file on any spec-producing envelope, so the
  // replay harness cannot reach absence.)
  const dir = makeTempDir();
  try {
    seedTicket(dir);
    const envelopePath = writeCannedEnvelope(
      dir,
      refineEnvelope({
        proposed_state: "needs-info",
        output_artifacts: [],
        evidence_refs: [],
      }),
    );

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `a needs-info refusal must apply T07, not be refused by the spec check; stderr: ${result.stderr}`,
    );
    const summary = JSON.parse(result.stdout.trim()) as { transition_id: string };
    assert.equal(summary.transition_id, "T07");
  } finally {
    cleanup();
  }
});

// A ticket with no acceptance criterion has nothing to implement against
// and nothing to verify against. The 2026-10-20 sweep's ticket 05 (FR-3,
// static assets) shipped with an empty checklist — the spec had no
// criterion for that requirement — and the verify role invented a
// criterion id ("FR-3") to verify against. The refusal happens BEFORE the
// agent runs, so the replay driver is not needed here: the dispatch never
// reaches the model.
test("dispatch: an implement dispatch refuses a ticket with no acceptance criterion", async () => {
  const dir = makeTempDir();
  try {
    const issuesDir = join(dir, ".scratch", FEATURE, "issues");
    mkdirSync(issuesDir, { recursive: true });
    const ticketPath = join(issuesDir, "01-trailing-braces.md");
    writeFileSync(
      ticketPath,
      `Status: ready-to-implement

# 05: FR-3 — static assets

**What to build:** Express serves static assets at \`/\` and \`/static/app.js\`.
**Source:** .scratch/l3sf-hydrate/spec.md

## Audit
`,
      "utf8",
    );

    const result = runL3sf(
      { OPENCODE_BIN: DRIVER_PATH, L3SF_REPLAY_ENVELOPE: "/nonexistent" },
      "dispatch",
      "01",
      `--feature=${FEATURE}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1, `expected a refusal; stdout: ${result.stdout}`);
    const refusal = JSON.parse(result.stderr.trim()) as {
      refusalCode?: string;
      message?: string;
    };
    assert.equal(
      refusal.refusalCode,
      "TICKET_NO_ACCEPTANCE_CRITERIA",
      `refusalCode must name the reason; got: ${result.stderr}`,
    );
    assert.match(
      refusal.message ?? "",
      /nothing to implement against and nothing to verify against/,
    );
    // The ticket is unchanged: a refused dispatch writes no state.
    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(onDisk, /Status: ready-to-implement/);
  } finally {
    cleanup();
  }
});
