import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  parseAcceptanceCriteriaFromSpec,
  parseTicketContent,
  renderAcceptanceChecklist,
  regenerateAcceptanceChecklist,
  writeTicketContentAtomically,
  computeAcceptanceChecklistUpdate,
} from "../../lib/ticket-file.ts";

const SPEC = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# Test Spec

## Testable Acceptance Criteria

- [ ] Given X, when Y, then Z _(lifted)_
- [ ] Given A, when B, then C _(refined)_
- [ ] Given D, when E, then F _(dropped)_

## Source notes

- "Given A, when B, then C" was refined at T06
`;

const SPEC_NO_MARKERS = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Testable Acceptance Criteria

- [ ] Given X, when Y, then Z
- [ ] Given A, when B, then C
`;

const TICKET_BODY = `**What to build:** stuff

**Blocked by:** None

- [ ] old AC
- [ ] Given X, when Y, then Z

## Spec

### Problem Statement

TBD
`;

test("parseAcceptanceCriteriaFromSpec: extracts active and dropped ACs with markers", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(SPEC);
  assert.equal(parsed.specVersion, "1.0.0");
  assert.equal(parsed.acceptanceCriteriaVersion, "1.0.0");
  assert.equal(parsed.active.length, 2);
  assert.equal(parsed.dropped.length, 1);
  assert.equal(parsed.active[0]?.marker, "lifted");
  assert.equal(parsed.active[0]?.cleanText, "Given X, when Y, then Z");
  assert.equal(parsed.active[1]?.marker, "refined");
  assert.equal(parsed.active[1]?.cleanText, "Given A, when B, then C");
  assert.equal(parsed.dropped[0]?.marker, "dropped");
  assert.equal(parsed.dropped[0]?.dropped, true);
  assert.equal(parsed.dropped[0]?.cleanText, "Given D, when E, then F");
});

test("parseAcceptanceCriteriaFromSpec: treats unmarked ACs as null marker", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(SPEC_NO_MARKERS);
  assert.equal(parsed.active.length, 2);
  assert.equal(parsed.dropped.length, 0);
  assert.equal(parsed.active[0]?.marker, null);
  assert.equal(parsed.active[0]?.cleanText, "Given X, when Y, then Z");
});

test("parseAcceptanceCriteriaFromSpec: returns empty list when section is missing", () => {
  const noSection = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

## Problem Statement

stuff
`;
  const parsed = parseAcceptanceCriteriaFromSpec(noSection);
  assert.equal(parsed.active.length, 0);
  assert.equal(parsed.dropped.length, 0);
});

test("renderAcceptanceChecklist: replace mode strips markers", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(SPEC);
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: TICKET_BODY,
    mode: "replace",
  });
  assert.deepEqual(rendered.activeLines, [
    "- [ ] Given X, when Y, then Z",
    "- [ ] Given A, when B, then C",
  ]);
  assert.equal(rendered.droppedLines.length, 1);
  assert.match(rendered.droppedLines[0] ?? "", /Given D, when E, then F/);
  assert.match(rendered.droppedLines[0] ?? "", /dropped/);
});

test("renderAcceptanceChecklist: append mode preserves existing items and adds new", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(SPEC);
  const body = `**What to build:** stuff

- [ ] Given X, when Y, then Z
- [ ] existing extra AC
`;
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: body,
    mode: "append",
  });
  // The first existing item matches a spec AC, so it's preserved. The
  // second existing item ("existing extra AC") is not in spec.md, so it
  // is preserved as-is (append does not delete). The second spec AC
  // ("Given A, when B, then C") is not in the body, so it's appended.
  assert.deepEqual(rendered.activeLines, [
    "- [ ] Given X, when Y, then Z",
    "- [ ] existing extra AC",
    "- [ ] Given A, when B, then C",
  ]);
});

test("renderAcceptanceChecklist: append mode preserves checked items", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(SPEC);
  const body = `- [x] Given X, when Y, then Z`;
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: body,
    mode: "append",
  });
  // The existing `[x]` is preserved (the implementer's check survives
  // a spec revision). No new items added because the second spec AC
  // (A/B/C) is not in the body but the first is, so it would be
  // appended... wait, no — the second spec AC IS not in the body, so it
  // gets appended.
  assert.deepEqual(rendered.activeLines, [
    "- [x] Given X, when Y, then Z",
    "- [ ] Given A, when B, then C",
  ]);
});

test("renderAcceptanceChecklist: append mode when body has no checklist uses spec list as-is", () => {
  const parsed = parseAcceptanceCriteriaFromSpec(SPEC);
  const body = `**What to build:** stuff\n\n## Spec\n`;
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: body,
    mode: "append",
  });
  assert.deepEqual(rendered.activeLines, [
    "- [ ] Given X, when Y, then Z",
    "- [ ] Given A, when B, then C",
  ]);
});

test("renderAcceptanceChecklist: replace mode removes dropped items from active", () => {
  // A spec.md with no dropped items should produce no dropped lines.
  const parsed = parseAcceptanceCriteriaFromSpec(SPEC_NO_MARKERS);
  const rendered = renderAcceptanceChecklist({
    specActive: parsed.active,
    specDropped: parsed.dropped,
    existingBody: TICKET_BODY,
    mode: "replace",
  });
  assert.equal(rendered.droppedLines.length, 0);
});

test("regenerateAcceptanceChecklist: writes the new body and returns an audit note", async () => {
  const dir = await mkdtemp(join(tmpdir(), "regen-ac-"));
  try {
    const ticketPath = join(dir, "ticket.md");
    const specPath = join(dir, "spec.md");
    await writeFile(specPath, SPEC, "utf8");
    await writeTicketContentAtomically(
      ticketPath,
      [
        "Status: ready-to-spec",
        "",
        TICKET_BODY,
        "",
        "## Audit",
        "",
      ].join("\n"),
    );
    const result = await regenerateAcceptanceChecklist({
      ticketPath,
      specPath,
      mode: "replace",
      operationId: "op-1",
      transitionId: "T06",
    });
    assert.equal(result.changed, true);
    assert.equal(result.auditEvent.event_type, "note");
    assert.equal(result.auditEvent.transition_id, "T06");
    assert.match(
      result.auditEvent.reason,
      /acceptance_criteria_version=1\.0\.0/,
    );
    // Read back the ticket file and confirm the body checklist was
    // replaced with the spec.md active list (markers stripped).
    assert.match(
      result.auditEvent.reason,
      /^acceptance-criteria checklist replaced from spec\.md /,
    );
    const newContent = await readFile(ticketPath, "utf8");
    assert.match(newContent, /- \[ \] Given X, when Y, then Z/);
    assert.match(newContent, /- \[ \] Given A, when B, then C/);
    assert.doesNotMatch(newContent, /_\(lifted\)_/);
    assert.doesNotMatch(newContent, /_\(refined\)_/);
    // Dropped subsection is present.
    assert.match(newContent, /### Dropped/);
    assert.match(newContent, /Given D, when E, then F/);
    // The original "old AC" item is gone (replace mode overwrites).
    assert.doesNotMatch(newContent, /^- \[ \] old AC$/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("regenerateAcceptanceChecklist: append mode preserves checked items in the file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "regen-ac-"));
  try {
    const ticketPath = join(dir, "ticket.md");
    const specPath = join(dir, "spec.md");
    await writeFile(specPath, SPEC, "utf8");
    await writeTicketContentAtomically(
      ticketPath,
      [
        "Status: spec-awaiting-human",
        "",
        "**What to build:** stuff",
        "",
        "- [x] Given X, when Y, then Z",
        "",
        "## Audit",
        "",
      ].join("\n"),
    );
    const result = await regenerateAcceptanceChecklist({
      ticketPath,
      specPath,
      mode: "append",
      operationId: "op-2",
      transitionId: "T09",
    });
    assert.equal(result.auditEvent.transition_id, "T09");
    // Regression (QA 2026-10-16-full, bug 05): the past-tense verb is
    // `${mode}d` as a suffix, which rendered append mode as "appendd".
    assert.match(
      result.auditEvent.reason,
      /^acceptance-criteria checklist appended from spec\.md /,
    );
    const newContent = await readFile(ticketPath, "utf8");
    // The implementer's `[x]` is preserved.
    assert.match(newContent, /- \[x\] Given X, when Y, then Z/);
    // The new spec AC is appended.
    assert.match(newContent, /- \[ \] Given A, when B, then C/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("regenerateAcceptanceChecklist: refuses when spec.md has no frontmatter versions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "regen-ac-"));
  try {
    const ticketPath = join(dir, "ticket.md");
    const specPath = join(dir, "spec.md");
    await writeFile(specPath, "no frontmatter here\n", "utf8");
    await writeTicketContentAtomically(
      ticketPath,
      ["Status: ready-to-spec", "", "## Audit", ""].join("\n"),
    );
    await assert.rejects(
      () =>
        regenerateAcceptanceChecklist({
          ticketPath,
          specPath,
          mode: "replace",
          operationId: "op-3",
          transitionId: "T06",
        }),
      /no spec_version/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Independence regression guard (ADR-0020, ticket `t06-fast-forward/01` AC-4):
// `computeAcceptanceChecklistUpdate` is the function the dispatch verb calls
// on both the Sub-agent path and the spec-probe fast-forward path. The
// fast-forward path passes a synthetic envelope instead of a Sub-agent
// envelope, so the function MUST be parameter-only — no thread-local state,
// no in-memory cache, no Sub-agent-context dependency. Two calls on the
// same inputs MUST produce the same newBody and auditEvent, byte-for-byte.
test("computeAcceptanceChecklistUpdate: independence — same inputs, same output (ADR-0020 fast-forward guard)", () => {
  const ticket = parseTicketContent(
    "/tmp/independence-ticket.md",
    "Status: ready-to-spec\n\n**What to build:** stuff\n\n- [ ] old AC\n\n## Audit\n",
  );
  const specContent = SPEC;
  const args = {
    ticket,
    specContent,
    mode: "replace" as const,
    operationId: "op-independence",
    transitionId: "T06" as const,
  };
  const first = computeAcceptanceChecklistUpdate(args);
  const second = computeAcceptanceChecklistUpdate(args);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.equal(first.newBody, second.newBody);
  // The audit event embeds the operationId and a generated event_id; the
  // event_id is per-call, but the rendered body and the rest of the audit
  // event shape are deterministic for fixed inputs. Compare the deterministic
  // surface (newBody + auditEvent fields that don't vary per call).
  assert.equal(first.auditEvent.transition_id, second.auditEvent.transition_id);
  assert.equal(first.auditEvent.event_type, second.auditEvent.event_type);
  assert.equal(first.auditEvent.from_state, second.auditEvent.from_state);
  assert.equal(first.auditEvent.to_state, second.auditEvent.to_state);
  assert.equal(first.auditEvent.actor_type, second.auditEvent.actor_type);
  assert.equal(first.auditEvent.actor_id, second.auditEvent.actor_id);
  assert.equal(first.auditEvent.reason, second.auditEvent.reason);
});
