import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { TICKET_STATES } from "../lib/state-machine.ts";

const CONSUMED = readFileSync(
  new URL("../docs/agents/triage-labels.md", import.meta.url),
  "utf8",
);
const CUSTOMIZED = readFileSync(
  new URL("../.opencode/skills/setup-matt-pocock-skills/triage-labels.md", import.meta.url),
  "utf8",
);

const EXPECTED_ROLES = [
  "needs-triage",
  "needs-info",
  "ready-for-agent",
  "ready-for-human",
  "wontfix",
];

// Parses the first markdown table in a doc into raw rows of cells. Cells are
// stripped of surrounding backticks. Only the first table is parsed; the
// 13-state reference block in the customized doc is appended as a bulleted
// list, so it cannot leak in here.
function firstTable(markdown: string): string[][] {
  const rows: string[][] = [];
  let headerSeen = false;
  for (const line of markdown.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) {
      if (rows.length > 0) break;
      continue;
    }
    const cells = trimmed
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim().replace(/^`|`$/g, ""));
    if (cells.every((cell) => cell === "" || /^-+$/.test(cell))) continue;
    if (!headerSeen) {
      headerSeen = true;
      continue;
    }
    rows.push(cells);
  }
  return rows;
}

// Parses the 13-state reference block (the bulleted list under the
// "## Full canonical vocabulary" heading) into ordered state strings.
function referenceStates(markdown: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) =>
    line.trim().startsWith("## Full canonical vocabulary"),
  );
  assert.ok(start >= 0, "reference block heading missing");
  const states: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const match = /^-\s+`([^`]+)`$/.exec(line.trim());
    if (match) {
      states.push(match[1]!);
    } else if (states.length > 0) {
      break;
    }
  }
  return states;
}

// --- Consumed doc: docs/agents/triage-labels.md ----------------------------
// Tracks the upstream matt pocock `triage` skill vocabulary. Two-column
// (role, meaning) reference; no mapping, no DSF references.

test("triage-labels (consumed): first table is the five matt-pocock roles, in order", () => {
  assert.deepEqual(
    firstTable(CONSUMED).map((row) => row[0]),
    EXPECTED_ROLES,
  );
});

test("triage-labels (consumed): every role has a non-empty meaning", () => {
  for (const row of firstTable(CONSUMED)) {
    assert.ok(row.length >= 2, `role row has fewer than 2 cells: ${JSON.stringify(row)}`);
    assert.ok((row[1] ?? "").length > 0, `role '${row[0]}' has no meaning`);
  }
});

// --- Customized template: .opencode/skills/setup-matt-pocock-skills/triage-labels.md ---
// DSF-specific fork that maps the five roles onto Canonical ticket states and
// lists the full 13-state vocabulary.

test("triage-labels (customized): first table maps the five matt-pocock roles, in order", () => {
  assert.deepEqual(
    firstTable(CUSTOMIZED).map((row) => row[0]),
    EXPECTED_ROLES,
  );
});

test("triage-labels (customized): every mapping value is a canonical ticket state", () => {
  const valid = new Set<string>(TICKET_STATES);
  for (const row of firstTable(CUSTOMIZED)) {
    assert.ok(
      row.length >= 3,
      `mapping row has fewer than 3 cells: ${JSON.stringify(row)}`,
    );
    const state = row[1]!;
    assert.ok(
      valid.has(state),
      `'${state}' is not a canonical ticket state`,
    );
  }
});

test("triage-labels (customized): legacy AFK/human roles map to non-identity DSF states", () => {
  const byRole = new Map(
    firstTable(CUSTOMIZED).map((row) => [row[0]!, row[1]!] as const),
  );
  assert.equal(byRole.get("ready-for-agent"), "ready-to-implement");
  assert.equal(byRole.get("ready-for-human"), "awaiting-human-decision");
  assert.notEqual(byRole.get("ready-for-agent"), "ready-for-agent");
  assert.notEqual(byRole.get("ready-for-human"), "ready-for-human");
});

test("triage-labels (customized): reference block lists exactly the canonical TICKET_STATES", () => {
  assert.deepEqual(referenceStates(CUSTOMIZED), [...TICKET_STATES]);
});